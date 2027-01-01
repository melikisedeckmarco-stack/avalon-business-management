import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BellRing, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { lazyWithRetry, preloadComponent } from './utils/lazyWithRetry';
import type { User as FirebaseUser } from 'firebase/auth';
import { AppShell } from './components/AppShell';
import { GpsLocationPromptBar } from './components/GpsLocationPromptBar';
import { playNewOrderChime, useDevicePresence } from './hooks/useDevicePresence';
import { usePublicLiveSocket } from './hooks/usePublicLiveSocket';
import type {
  CloudVaultExportPayload,
  RemoteWorkspaceIndex,
} from './services/cloudVault';
import { PWAOfflineBanner } from './components/PWAControls';
import type { SmsImageScanResponse } from './components/TransactionFormView';
import type { SmartCalcTab } from './components/AvalonSmartCalculatorModal';
import avalonEagleLogo from './assets/avalon-eagle.png';

const AvalonSmartCalculatorModal = lazyWithRetry(() =>
  import('./components/AvalonSmartCalculatorModal').then((m) => ({
    default: m.AvalonSmartCalculatorModal,
  }))
);

const AccountAndAdminModal = lazyWithRetry(() =>
  import('./components/AccountAndAdminModal').then((m) => ({ default: m.AccountAndAdminModal }))
);
const GlobalSearchModal = lazyWithRetry(() =>
  import('./components/GlobalSearchModal').then((m) => ({ default: m.GlobalSearchModal }))
);
const AuditLogsView = lazyWithRetry(() =>
  import('./components/BranchesAndAuditView').then((m) => ({ default: m.AuditLogsView }))
);
const BranchesView = lazyWithRetry(() =>
  import('./components/BranchesAndAuditView').then((m) => ({ default: m.BranchesView }))
);
const DashboardView = lazyWithRetry(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const DeviceAlarmOverlay = lazyWithRetry(() =>
  import('./components/DeviceAlarmOverlay').then((m) => ({ default: m.DeviceAlarmOverlay }))
);
const FloatManagementView = lazyWithRetry(() =>
  import('./components/FloatManagementView').then((m) => ({ default: m.FloatManagementView }))
);
const GpsCommandCenterView = lazyWithRetry(() =>
  import('./components/GpsCommandCenterView').then((m) => ({ default: m.GpsCommandCenterView }))
);
const HotspotView = lazyWithRetry(() =>
  import('./components/HotspotView').then((m) => ({ default: m.HotspotView }))
);
const LedgerView = lazyWithRetry(() =>
  import('./components/LedgerView').then((m) => ({ default: m.LedgerView }))
);
const LoginScreen = lazyWithRetry(() =>
  import('./components/LoginScreen').then((m) => ({ default: m.LoginScreen }))
);
const PublicWebsiteLanding = lazyWithRetry(() =>
  import('./components/PublicWebsiteLanding').then((m) => ({ default: m.PublicWebsiteLanding }))
);
const PublicSpinLotteryPage = lazyWithRetry(() =>
  import('./components/PublicSpinLotteryPage').then((m) => ({ default: m.PublicSpinLotteryPage }))
);
const PublicWifiPortal = lazyWithRetry(() =>
  import('./components/PublicWifiPortal').then((m) => ({ default: m.PublicWifiPortal }))
);
const MessagingCenterView = lazyWithRetry(() =>
  import('./components/MessagingCenterView').then((m) => ({ default: m.MessagingCenterView }))
);
const SpinLotteryAdminView = lazyWithRetry(() =>
  import('./components/SpinLotteryAdminView').then((m) => ({ default: m.SpinLotteryAdminView }))
);
const CustomerOrdersAdminView = lazyWithRetry(() =>
  import('./components/CustomerOrdersAdminView').then((m) => ({
    default: m.CustomerOrdersAdminView,
  }))
);
const EmploymentContractsView = lazyWithRetry(() =>
  import('./components/EmploymentContractsView').then((m) => ({
    default: m.EmploymentContractsView,
  }))
);
const AvalonPayBlueprintView = lazyWithRetry(() =>
  import('./components/AvalonPayBlueprintView').then((m) => ({ default: m.AvalonPayBlueprintView }))
);
const ReportsView = lazyWithRetry(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const TransactionFormView = lazyWithRetry(() =>
  import('./components/TransactionFormView').then((m) => ({ default: m.TransactionFormView }))
);
const BusinessDashboardView = lazyWithRetry(() =>
  import('./components/business/BusinessDashboardView').then((m) => ({
    default: m.BusinessDashboardView,
  }))
);
const BusinessReportsView = lazyWithRetry(() =>
  import('./components/business/BusinessReportsView').then((m) => ({
    default: m.BusinessReportsView,
  }))
);
const BusinessSettingsView = lazyWithRetry(() =>
  import('./components/business/BusinessSettingsView').then((m) => ({
    default: m.BusinessSettingsView,
  }))
);
const CustomersAndLoyaltyView = lazyWithRetry(() =>
  import('./components/business/CustomersAndLoyaltyView').then((m) => ({
    default: m.CustomersAndLoyaltyView,
  }))
);
const InventoryControlView = lazyWithRetry(() =>
  import('./components/business/InventoryControlView').then((m) => ({
    default: m.InventoryControlView,
  }))
);
const OwnerConsolidatedView = lazyWithRetry(() =>
  import('./components/business/OwnerConsolidatedView').then((m) => ({
    default: m.OwnerConsolidatedView,
  }))
);
const PosTerminalView = lazyWithRetry(() =>
  import('./components/business/PosTerminalView').then((m) => ({ default: m.PosTerminalView }))
);
const ProductsCatalogView = lazyWithRetry(() =>
  import('./components/business/ProductsCatalogView').then((m) => ({
    default: m.ProductsCatalogView,
  }))
);
const PurchasesAndSuppliersView = lazyWithRetry(() =>
  import('./components/business/PurchasesAndSuppliersView').then((m) => ({
    default: m.PurchasesAndSuppliersView,
  }))
);
const StaffAndShiftsView = lazyWithRetry(() =>
  import('./components/business/StaffAndShiftsView').then((m) => ({
    default: m.StaffAndShiftsView,
  }))
);
const BranchAssetsModal = lazyWithRetry(() =>
  import('./components/business/BranchAssetsModal').then((m) => ({ default: m.BranchAssetsModal }))
);

// Background prefetch helpers for instant zero-delay route switching
const prefetchProductsCatalog = () => preloadComponent(() => import('./components/business/ProductsCatalogView'));
const prefetchPosTerminal = () => preloadComponent(() => import('./components/business/PosTerminalView'));
const prefetchBusinessDashboard = () => preloadComponent(() => import('./components/business/BusinessDashboardView'));
const prefetchInventory = () => preloadComponent(() => import('./components/business/InventoryControlView'));
const prefetchCustomerOrders = () => preloadComponent(() => import('./components/CustomerOrdersAdminView'));

function LazyViewFallback({ fullScreen = false }: { fullScreen?: boolean }) {
  const [loadStage, setLoadStage] = useState<'NORMAL' | 'SLOW' | 'TIMEOUT'>('NORMAL');

  useEffect(() => {
    const slowTimer = window.setTimeout(() => setLoadStage('SLOW'), 2500);
    const timeoutTimer = window.setTimeout(() => setLoadStage('TIMEOUT'), 5500);
    return () => {
      window.clearTimeout(slowTimer);
      window.clearTimeout(timeoutTimer);
    };
  }, []);

  return (
    <div
      className={
        fullScreen
          ? 'min-h-screen bg-royal-950 text-white flex flex-col items-center justify-center p-6 text-center gap-3.5'
          : 'min-h-[40vh] flex flex-col items-center justify-center p-6 text-center gap-3.5 text-slate-600'
      }
    >
      <div
        className={
          fullScreen
            ? 'w-9 h-9 rounded-full border-2 border-amber-400 border-t-transparent animate-spin'
            : 'w-8 h-8 rounded-full border-2 border-royal-700 border-t-transparent animate-spin'
        }
      />
      <div className="flex flex-col items-center gap-1.5 max-w-xs">
        <p className={fullScreen ? 'text-xs text-blue-200' : 'text-xs text-slate-500 font-medium'}>
          {loadStage === 'NORMAL' && 'Inapakia ukurasa...'}
          {loadStage === 'SLOW' && 'Inakamilisha kupakia... mtandao uko taratibu kidogo.'}
          {loadStage === 'TIMEOUT' && 'Upakiaji umechukua muda mrefu kidogo kwa sababu ya mtandao.'}
        </p>
        {loadStage === 'TIMEOUT' && (
          <button
            type="button"
            onClick={() => {
              try {
                window.location.reload();
              } catch {
                window.location.href = window.location.href;
              }
            }}
            className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-slate-950 font-bold text-xs shadow-md transition-all active:scale-95 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Pakia Upya / Jaribu Tena
          </button>
        )}
      </div>
    </div>
  );
}
import type {
  Business,
  BusinessAppState,
  BusinessRoute,
  Customer,
  CustomerCreditRepayment,
  PosSale,
  QueuedPosSalePayload,
  StockTransfer,
} from './businessTypes';
import type {
  AppModule,
  AppRoute,
  AvalonAppState,
  BranchCalculatedBalances,
  ProviderId,
  Transaction,
  TransactionType,
  UserAccount,
} from './types';
import { computeBranchBalances } from './utils/balanceEngine';
import {
  flushLocalOfflineOutbox,
  loadLocalOfflineOutbox,
  sendDirectMessage,
  type DirectMessagePayload,
} from './utils/messagingClient';
import {
  loadPosOfflineQueue,
  savePosOfflineQueue,
} from './utils/posStorage';
import {
  buildIdempotencyKey,
  buildNavHash,
  clearOfflineSnapshot,
  clearPersistedNavState,
  getOrCreateClientDeviceId,
  isDuplicateTransaction,
  loadCachedRuntimeMode,
  loadOfflineQueue,
  loadOfflineSnapshot,
  loadPersistedNavState,
  parseNavHash,
  saveCachedRuntimeMode,
  saveCompanyRecoveryPack,
  saveOfflineQueue,
  saveOfflineSnapshot,
  savePersistedNavState,
  saveUiSubState,
  type OfflineSessionSnapshot,
} from './utils/storage';

const EMPTY_MONEY_STATE: AvalonAppState = {
  branches: [],
  transactions: [],
  floatAdjustments: [],
  reconciliations: [],
  auditLogs: [],
  lastSimulatedSyncAt: null,
  dataSourceMode: 'DEMO_BACKEND',
};

const EMPTY_BUSINESS_STATE: BusinessAppState = {
  businesses: [],
  branches: [],
  terminals: [],
  categories: [],
  products: [],
  inventory: [],
  stockMovements: [],
  stockTransfers: [],
  stockCounts: [],
  suppliers: [],
  purchaseOrders: [],
  supplierPayments: [],
  customers: [],
  creditRepayments: [],
  shifts: [],
  attendance: [],
  expenses: [],
  employees: [],
  sales: [],
  auditLogs: [],
  lastPosSyncAt: null,
};

export default function App() {
  // Keep auth Bearer token (if any) in React memory only (never localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserAccount | null>(null);
  const [isHydratingAuth, setIsHydratingAuth] = useState<boolean>(true);
  const [bootedOfflineSnapshot, setBootedOfflineSnapshot] = useState<boolean>(false);
  const [demoModeAllowed, setDemoModeAllowed] = useState<boolean>(() => {
    const cached = loadCachedRuntimeMode();
    return cached?.demoModeAllowed === true;
  });
  const [staffAccounts, setStaffAccounts] = useState<UserAccount[]>([]);
  const [adminModalState, setAdminModalState] = useState<{
    open: boolean;
    tab: 'DEVICES' | 'STAFF' | 'FLEET' | 'BACKUPS' | 'LAUNCH';
  }>({ open: false, tab: 'DEVICES' });
  const [searchModalOpen, setSearchModalOpen] = useState<boolean>(false);
  const [qrModalOpen, setQrModalOpen] = useState<boolean>(false);
  const [playbookModalOpen, setPlaybookModalOpen] = useState<boolean>(false);
  const [calculatorModalOpen, setCalculatorModalOpen] = useState<boolean>(false);
  const syncVersionsRef = useRef<{ moneyVersion: number; businessVersion: number } | null>(null);
  const moneyStateReadyRef = useRef<boolean>(false);
  const bizStateReadyRef = useRef<boolean>(false);

  // Firebase Cloud Vault state
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState<boolean>(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<{
    status: 'DISCONNECTED' | 'SYNCING' | 'SYNCED' | 'ERROR';
    email: string | null;
    lastSyncedAt: string | null;
    error?: string;
  }>({
    status: 'DISCONNECTED',
    email: null,
    lastSyncedAt: null,
  });
  const remoteCloudIndexRef = useRef<RemoteWorkspaceIndex | null>(null);
  const cloudSyncInFlightRef = useRef<boolean>(false);

  const [bizInitialFetchDone, setBizInitialFetchDone] = useState<boolean>(() => {
    const snap = loadOfflineSnapshot();
    return Boolean(snap?.businessState?.businesses?.length);
  });

  // Resolve initial navigation synchronously from URL hash or persisted localStorage so reloads
  // stay on POS / Hotspot / current page without flashing Overview
  const initialBootNav = useMemo(() => {
    const snap = loadOfflineSnapshot();
    const saved = loadPersistedNavState(snap?.user?.id);
    const hashNav = parseNavHash();
    const module: AppModule =
      hashNav?.module || saved?.module || 'MONEY_SERVICES';
    const moneyRoute: AppRoute =
      hashNav?.moneyRoute || saved?.moneyRoute || 'DASHBOARD';
    const bizRoute: BusinessRoute =
      hashNav?.bizRoute || saved?.bizRoute || 'BIZ_DASHBOARD';
    const selectedBusinessId =
      hashNav?.businessId || saved?.selectedBusinessId || '';
    return {
      module,
      moneyRoute,
      bizRoute,
      selectedBranchId: saved?.selectedBranchId || 'ALL',
      selectedBusinessId,
      selectedBizBranchId: saved?.selectedBizBranchId || 'ALL',
    };
  }, []);

  // Active Module
  const [activeModule, setActiveModule] = useState<AppModule>(initialBootNav.module);

  // Module 1: Money Services state
  const [serverState, setServerState] =
    useState<AvalonAppState>(EMPTY_MONEY_STATE);
  const [offlineQueue, setOfflineQueue] = useState<Transaction[]>(() =>
    loadOfflineQueue()
  );
  const [activeRoute, setActiveRoute] = useState<AppRoute>(initialBootNav.moneyRoute);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBootNav.selectedBranchId);
  const [quickTxType, setQuickTxType] = useState<TransactionType>('CASH_IN');

  // Module 2: Business Management state
  const [businessState, setBusinessState] = useState<BusinessAppState>(
    EMPTY_BUSINESS_STATE
  );
  const [offlinePosQueue, setOfflinePosQueue] = useState<QueuedPosSalePayload[]>(
    () => loadPosOfflineQueue()
  );
  const [activeBizRoute, setActiveBizRoute] =
    useState<BusinessRoute>(initialBootNav.bizRoute);
  const [selectedBusinessId, setSelectedBusinessId] = useState<string>(initialBootNav.selectedBusinessId);
  const [selectedBizBranchId, setSelectedBizBranchId] = useState<string>(initialBootNav.selectedBizBranchId);
  const [showBranchAssetsModal, setShowBranchAssetsModal] = useState<boolean>(false);

  // Internal Staff Navigation History (supports in-app Back arrow + phone/browser Back button)
  type NavSnapshot = {
    module: AppModule;
    moneyRoute: AppRoute;
    bizRoute: BusinessRoute;
    businessId: string;
  };
  const [navHistory, setNavHistory] = useState<NavSnapshot[]>([]);
  const navHistoryRef = useRef<NavSnapshot[]>([]);
  navHistoryRef.current = navHistory;
  const navStateRef = useRef<NavSnapshot>({
    module: 'MONEY_SERVICES',
    moneyRoute: 'DASHBOARD',
    bizRoute: 'BIZ_DASHBOARD',
    businessId: '',
  });
  navStateRef.current = {
    module: activeModule,
    moneyRoute: activeRoute,
    bizRoute: activeBizRoute,
    businessId: selectedBusinessId,
  };

  // Connectivity & Sync flags
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [outboxPendingCount, setOutboxPendingCount] = useState<number>(() =>
    loadLocalOfflineOutbox().length
  );
  const [pendingCustomerOrdersCount, setPendingCustomerOrdersCount] = useState<number>(0);
  const [newOrderToast, setNewOrderToast] = useState<{
    id: string;
    trackingCode?: string;
    customerName?: string;
    totalAmountTzs?: number;
  } | null>(null);
  const prevPendingOrdersRef = useRef<number | null>(null);
  const newOrderToastTimerRef = useRef<number | null>(null);
  const [showLoginView, setShowLoginView] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.pathname === '/login' ||
      window.location.search.includes('view=login')
    );
  });
  const [isWifiPortalRoute, setIsWifiPortalRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname.toLowerCase();
    const s = window.location.search.toLowerCase();
    return (
      p === '/wifi' ||
      p === '/portal' ||
      p === '/wifi-portal' ||
      s.includes('wifi=1') ||
      s.includes('portal=1')
    );
  });
  const [isSpinLotteryRoute, setIsSpinLotteryRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname.toLowerCase();
    const s = window.location.search.toLowerCase();
    return (
      p === '/spin' ||
      p === '/bahati-nasibu' ||
      p === '/lottery' ||
      s.includes('spin=1')
    );
  });

  const userLoggedInRef = useRef<boolean>(false);
  userLoggedInRef.current = Boolean(user);

  const navigateWithHistory = useCallback(
    (patch: Partial<NavSnapshot>) => {
      const cur = navStateRef.current;
      const next: NavSnapshot = {
        module: patch.module ?? cur.module,
        moneyRoute: patch.moneyRoute ?? cur.moneyRoute,
        bizRoute: patch.bizRoute ?? cur.bizRoute,
        businessId: patch.businessId ?? cur.businessId,
      };
      if (
        next.module === cur.module &&
        next.moneyRoute === cur.moneyRoute &&
        next.bizRoute === cur.bizRoute &&
        next.businessId === cur.businessId
      ) {
        return;
      }
      setNavHistory((prev) => [...prev.slice(-29), cur]);
      setActiveModule(next.module);
      setActiveRoute(next.moneyRoute);
      setActiveBizRoute(next.bizRoute);
      if (patch.businessId !== undefined) {
        setSelectedBusinessId(next.businessId);
      }
      if (typeof window !== 'undefined') {
        try {
          const baseHref = window.location.href.split('#')[0];
          const nextHash = buildNavHash({
            module: next.module,
            moneyRoute: next.moneyRoute,
            bizRoute: next.bizRoute,
            businessId: next.businessId,
          });
          window.history.pushState(
            { ...(window.history.state || {}), avalonInternalNav: next },
            '',
            `${baseHref}${nextHash}`
          );
        } catch {
          // Ignore history API errors inside restricted frames
        }
      }
    },
    []
  );

  const handleSelectModule = useCallback(
    (mod: AppModule) => {
      navigateWithHistory({ module: mod });
    },
    [navigateWithHistory]
  );

  const handleNavigateMoney = useCallback(
    (route: AppRoute) => {
      navigateWithHistory({ module: 'MONEY_SERVICES', moneyRoute: route });
    },
    [navigateWithHistory]
  );

  const handleNavigateBiz = useCallback(
    (route: BusinessRoute) => {
      navigateWithHistory({ module: 'BUSINESS_MANAGEMENT', bizRoute: route });
    },
    [navigateWithHistory]
  );

  const getHomeSnapshot = useCallback((u: UserAccount | null): NavSnapshot => {
    if (!u) {
      return {
        module: 'MONEY_SERVICES',
        moneyRoute: 'DASHBOARD',
        bizRoute: 'BIZ_DASHBOARD',
        businessId: '',
      };
    }
    const defaultBizRoute: BusinessRoute = u.role === 'CASHIER' ? 'POS' : 'BIZ_DASHBOARD';
    const defaultModule: AppModule =
      u.role === 'OWNER' || (u.role === 'AUDITOR' && u.moduleAccess === 'BOTH')
        ? 'OWNER_CONSOLIDATED'
        : u.moduleAccess === 'HOTSPOT_WIFI'
        ? 'HOTSPOT_WIFI'
        : u.moduleAccess === 'BUSINESS' || u.role === 'BUSINESS_MANAGER'
        ? 'BUSINESS_MANAGEMENT'
        : 'MONEY_SERVICES';
    return {
      module: defaultModule,
      moneyRoute: 'DASHBOARD',
      bizRoute: defaultBizRoute,
      businessId: u.businessId || navStateRef.current.businessId,
    };
  }, []);

  const handleGoBack = useCallback(() => {
    const prev = navHistoryRef.current;
    let nextSnap: NavSnapshot;
    if (prev.length > 0) {
      nextSnap = prev[prev.length - 1];
      setNavHistory(prev.slice(0, -1));
      setActiveModule(nextSnap.module);
      setActiveRoute(nextSnap.moneyRoute);
      setActiveBizRoute(nextSnap.bizRoute);
      if (nextSnap.businessId) {
        setSelectedBusinessId(nextSnap.businessId);
      }
    } else {
      // Smart fallback when no prior history exists (e.g., after reload on a sub-page)
      const cur = navStateRef.current;
      const home = getHomeSnapshot(userRef.current);
      if (cur.module === 'MONEY_SERVICES' && cur.moneyRoute !== 'DASHBOARD') {
        nextSnap = { ...cur, moneyRoute: 'DASHBOARD' };
        setActiveRoute('DASHBOARD');
      } else if (
        cur.module === 'BUSINESS_MANAGEMENT' &&
        cur.bizRoute !== home.bizRoute
      ) {
        nextSnap = { ...cur, bizRoute: home.bizRoute };
        setActiveBizRoute(home.bizRoute);
      } else {
        nextSnap = home;
        setActiveModule(home.module);
        if (home.module === 'MONEY_SERVICES') setActiveRoute('DASHBOARD');
        if (home.module === 'BUSINESS_MANAGEMENT') setActiveBizRoute(home.bizRoute);
      }
    }
    if (typeof window !== 'undefined') {
      try {
        window.history.replaceState(
          { ...(window.history.state || {}), avalonInternalNav: nextSnap },
          '',
          window.location.href
        );
      } catch {
        // Ignore restricted frame errors
      }
    }
  }, [getHomeSnapshot]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = (ev: PopStateEvent) => {
      const stateObj = ev.state as { avalonInternalNav?: NavSnapshot } | null;
      if (userLoggedInRef.current && stateObj?.avalonInternalNav) {
        const snap = stateObj.avalonInternalNav;
        setActiveModule(snap.module);
        setActiveRoute(snap.moneyRoute);
        setActiveBizRoute(snap.bizRoute);
        if (snap.businessId) {
          setSelectedBusinessId(snap.businessId);
        }
        setNavHistory((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
        return;
      }
      if (userLoggedInRef.current && navHistory.length > 0) {
        handleGoBack();
        return;
      }
      setShowLoginView(
        window.location.pathname === '/login' ||
          window.location.search.includes('view=login')
      );
      const p = window.location.pathname.toLowerCase();
      const s = window.location.search.toLowerCase();
      setIsWifiPortalRoute(
        p === '/wifi' ||
          p === '/portal' ||
          p === '/wifi-portal' ||
          s.includes('wifi=1') ||
          s.includes('portal=1')
      );
      setIsSpinLotteryRoute(
        p === '/spin' ||
          p === '/bahati-nasibu' ||
          p === '/lottery' ||
          s.includes('spin=1')
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [handleGoBack, navHistory.length]);

  // Proactively prefetch core business views in the background only for business-enabled users when not on Save-Data
  useEffect(() => {
    if (!user || isOffline) return;
    const navConn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (navConn?.saveData) return;
    const canBiz =
      user.moduleAccess === 'BOTH' ||
      user.moduleAccess === 'BUSINESS' ||
      user.role === 'OWNER' ||
      user.role === 'BUSINESS_MANAGER';
    if (!canBiz) return;
    const idleTimer = window.setTimeout(() => {
      prefetchProductsCatalog();
      prefetchPosTerminal();
      prefetchBusinessDashboard();
    }, 1400);
    return () => window.clearTimeout(idleTimer);
  }, [user, isOffline]);

  // If actively navigating Business Management, ensure Products & POS are warm
  useEffect(() => {
    if (activeModule === 'BUSINESS_MANAGEMENT' && !isOffline) {
      prefetchProductsCatalog();
      prefetchPosTerminal();
    } else if (activeModule === 'CUSTOMER_ORDERS' && !isOffline) {
      prefetchCustomerOrders();
    } else if (activeBizRoute === 'INVENTORY' && !isOffline) {
      prefetchInventory();
    }
  }, [activeModule, activeBizRoute, isOffline]);

  // Persist offline queues safely on device
  useEffect(() => {
    saveOfflineQueue(offlineQueue);
  }, [offlineQueue]);

  useEffect(() => {
    savePosOfflineQueue(offlinePosQueue);
  }, [offlinePosQueue]);

  // Browser online/offline event listeners (debounced on offline to prevent mobile signal handoff flicker)
  useEffect(() => {
    let offlineTimer: number | null = null;
    const goOnline = () => {
      if (offlineTimer !== null) {
        window.clearTimeout(offlineTimer);
        offlineTimer = null;
      }
      setIsOffline(false);
    };
    const goOffline = () => {
      if (offlineTimer !== null) {
        window.clearTimeout(offlineTimer);
      }
      offlineTimer = window.setTimeout(() => {
        offlineTimer = null;
        if (typeof navigator === 'undefined' || !navigator.onLine) {
          setIsOffline(true);
        }
      }, 1500);
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      if (offlineTimer !== null) window.clearTimeout(offlineTimer);
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const authFetch = useCallback(
    async (url: string, options: RequestInit = {}) => {
      const headers = new Headers(options.headers || {});
      if (authToken) {
        headers.set('Authorization', `Bearer ${authToken}`);
      }
      if (!headers.has('X-Avalon-Client')) {
        headers.set('X-Avalon-Client', 'avalon-web');
      }
      if (!headers.has('X-Avalon-Device-Id')) {
        headers.set('X-Avalon-Device-Id', getOrCreateClientDeviceId());
      }
      if (options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return fetch(url, { ...options, credentials: 'include', headers });
    },
    [authToken]
  );

  const hasMoneyAccess = useMemo(
    () =>
      Boolean(
        user &&
          (user.role === 'OWNER' ||
            (user.moduleAccess !== 'BUSINESS' &&
              user.moduleAccess !== 'HOTSPOT_WIFI' &&
              user.role !== 'BUSINESS_MANAGER'))
      ),
    [user]
  );

  const hasBizAccess = useMemo(
    () =>
      Boolean(
        user &&
          (user.role === 'OWNER' ||
            (user.moduleAccess !== 'HOTSPOT_WIFI' &&
              (user.moduleAccess === 'BOTH' ||
                user.moduleAccess === 'BUSINESS' ||
                user.role === 'BUSINESS_MANAGER')))
      ),
    [user]
  );

  const currentPresenceRoute =
    activeModule === 'BUSINESS_MANAGEMENT'
      ? activeBizRoute
      : activeModule === 'OWNER_CONSOLIDATED' ||
        activeModule === 'EMPLOYMENT_CONTRACTS' ||
        activeModule === 'AVALON_PAY_BLUEPRINT' ||
        activeModule === 'GPS_CENTER' ||
        activeModule === 'HOTSPOT_WIFI' ||
        activeModule === 'MESSAGING_CENTER'
      ? activeModule
      : activeRoute;
  const devicePresence = useDevicePresence({
    user,
    authToken,
    isOffline,
    appRoute: currentPresenceRoute,
    authFetch,
  });

  const clearSessionState = useCallback(() => {
    clearOfflineSnapshot();
    setAuthToken(null);
    setUser(null);
    setBootedOfflineSnapshot(false);
    moneyStateReadyRef.current = false;
    bizStateReadyRef.current = false;
    syncVersionsRef.current = null;
    remoteCloudIndexRef.current = null;
    setServerState(EMPTY_MONEY_STATE);
    setBusinessState(EMPTY_BUSINESS_STATE);
    setSelectedBusinessId('');
    setNavHistory([]);
  }, []);

  // Lazily track Firebase Auth readiness & status for permanent Cloud Vault sync (Owner only, after idle)
  useEffect(() => {
    if (!user || user.role !== 'OWNER' || isOffline) return;
    let disposed = false;
    let unsub: (() => void) | null = null;
    const idleTimer = window.setTimeout(() => {
      void import('./firebase')
        .then(({ watchFirebaseAuthState }) => {
          if (disposed) return;
          unsub = watchFirebaseAuthState((fbUser) => {
            if (disposed) return;
            setFirebaseUser(fbUser);
            setFirebaseAuthReady(true);
            remoteCloudIndexRef.current = null;
            if (!fbUser) {
              setCloudSyncStatus({
                status: 'DISCONNECTED',
                email: null,
                lastSyncedAt: null,
              });
            } else {
              setCloudSyncStatus((prev) => ({
                ...prev,
                status: prev.status === 'DISCONNECTED' ? 'SYNCED' : prev.status,
                email: fbUser.email || prev.email,
                error: undefined,
              }));
            }
          });
        })
        .catch(() => {
          // Ignore optional Firebase preload failure
        });
    }, 1500);
    return () => {
      disposed = true;
      window.clearTimeout(idleTimer);
      unsub?.();
    };
  }, [user, isOffline]);

  const syncToCloudVault = useCallback(
    async (fbOverride?: FirebaseUser): Promise<{ ok: boolean; error?: string }> => {
      const targetFbUser = fbOverride || firebaseUser;
      if (!user || user.role !== 'OWNER' || isOffline || !targetFbUser) {
        return { ok: false, error: 'Cloud Vault requires Owner online session and Google sign-in.' };
      }
      if (cloudSyncInFlightRef.current) {
        return { ok: true };
      }
      cloudSyncInFlightRef.current = true;
      setCloudSyncStatus((prev) => ({
        ...prev,
        status: 'SYNCING',
        email: targetFbUser.email || prev.email,
        error: undefined,
      }));
      try {
        const [exportRes, { loadCloudVaultFromFirestore, syncCloudVaultToFirestore }] =
          await Promise.all([
            authFetch('/api/admin/cloud-vault/export'),
            import('./services/cloudVault'),
          ]);
        if (!exportRes.ok) {
          throw new Error('Imeshindikana kupata nakala ya data kutoka server.');
        }
        const exportPayload = (await exportRes.json()) as CloudVaultExportPayload;

        if (!remoteCloudIndexRef.current) {
          const loaded = await loadCloudVaultFromFirestore(targetFbUser);
          remoteCloudIndexRef.current = loaded.index;
        }

        const result = await syncCloudVaultToFirestore({
          firebaseUser: targetFbUser,
          exportPayload,
          remoteIndex: remoteCloudIndexRef.current,
        });
        remoteCloudIndexRef.current = result.index;
        const nowIso = new Date().toISOString();
        setCloudSyncStatus({
          status: 'SYNCED',
          email: targetFbUser.email || null,
          lastSyncedAt: nowIso,
        });
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Cloud sync imeshindwa.';
        setCloudSyncStatus((prev) => ({
          ...prev,
          status: 'ERROR',
          email: targetFbUser.email || prev.email,
          error: msg,
        }));
        return { ok: false, error: msg };
      } finally {
        cloudSyncInFlightRef.current = false;
      }
    },
    [user, isOffline, firebaseUser, authFetch]
  );

  const handleConnectGoogleCloud = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    try {
      const { signInWithGoogle } = await import('./firebase');
      const fbUser = await signInWithGoogle();
      setFirebaseUser(fbUser);
      setFirebaseAuthReady(true);
      remoteCloudIndexRef.current = null;
      return await syncToCloudVault(fbUser);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In imeshindwa.';
      return { ok: false, error: msg };
    }
  }, [syncToCloudVault]);

  const handleDisconnectGoogleCloud = useCallback(async () => {
    const { signOutFirebase } = await import('./firebase');
    await signOutFirebase();
    remoteCloudIndexRef.current = null;
    setFirebaseUser(null);
    setCloudSyncStatus({
      status: 'DISCONNECTED',
      email: null,
      lastSyncedAt: null,
    });
  }, []);

  const userId = user?.id;
  const userRole = user?.role;
  const userModuleAccess = user?.moduleAccess;
  const userBranchId = user?.branchId;
  const userBusinessId = user?.businessId;
  const userRef = useRef(user);
  userRef.current = user;
  const businessBranchesRef = useRef(businessState.branches);
  businessBranchesRef.current = businessState.branches;

  const refreshServerState = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser || isOffline || !hasMoneyAccess) return;
    try {
      const res = await authFetch('/api/state');
      if (res.status === 401) {
        clearSessionState();
        return;
      }
      if (res.ok) {
        let data = (await res.json()) as AvalonAppState;
        if (!demoModeAllowed) {
          const DEMO_BRANCH_IDS = new Set([
            'br-kariakoo',
            'br-arusha',
            'br-mwanza',
            'br-dodoma',
          ]);
          data = {
            ...data,
            branches: (data.branches || []).filter((b) => !DEMO_BRANCH_IDS.has(b.id)),
          };
        }
        moneyStateReadyRef.current = true;
        setServerState(data);
      }
    } catch {
      // Keep cached state
    }
  }, [userId, authFetch, isOffline, hasMoneyAccess, clearSessionState, demoModeAllowed]);

  const refreshBusinessState = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser || isOffline || !hasBizAccess) return;
    try {
      const res = await authFetch('/api/business/state');
      if (res.status === 401) {
        clearSessionState();
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as BusinessAppState;
        bizStateReadyRef.current = true;
        setBusinessState(data);
      }
    } catch {
      // Keep cached state
    } finally {
      setBizInitialFetchDone(true);
    }
  }, [userId, authFetch, isOffline, hasBizAccess, clearSessionState]);

  const refreshStaffAccounts = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser || isOffline) return;
    if (currentUser.role !== 'OWNER' && currentUser.role !== 'AUDITOR') {
      setStaffAccounts([currentUser]);
      return;
    }
    try {
      const res = await authFetch('/api/admin/staff');
      if (res.ok) {
        const data = (await res.json()) as { staff?: UserAccount[] };
        if (Array.isArray(data.staff)) {
          let staffList = data.staff;
          if (!demoModeAllowed) {
            const DEMO_STAFF_EMAILS = new Set([
              'owner@avalon.tz',
              'manager.dar@avalon.tz',
              'manager.mwanza@avalon.tz',
              'auditor@avalon.tz',
              'teller.kariakoo@avalon.tz',
              'teller.mwanza@avalon.tz',
              'teller.arusha@avalon.tz',
              'teller.dodoma@avalon.tz',
            ]);
            staffList = staffList.filter(
              (s) =>
                !DEMO_STAFF_EMAILS.has(s.email.toLowerCase()) &&
                !s.id.startsWith('usr-teller-') &&
                !s.id.startsWith('usr-mngr-')
            );
          }
          setStaffAccounts(staffList);
        }
      }
    } catch {
      // Ignore transient network errors
    }
  }, [userId, userRole, authFetch, isOffline, demoModeAllowed]);

  const refreshOutboxCount = useCallback(async () => {
    if (userModuleAccess === 'HOTSPOT_WIFI') {
      setOutboxPendingCount(0);
      return;
    }
    const localCount = loadLocalOfflineOutbox().length;
    if (!userId || isOffline) {
      setOutboxPendingCount(localCount);
      return;
    }
    try {
      const res = await authFetch('/api/messages/state');
      if (res.ok) {
        const data = (await res.json()) as {
          counts?: { QUEUED?: number; FAILED?: number };
        };
        const serverPending =
          Number(data.counts?.QUEUED || 0) + Number(data.counts?.FAILED || 0);
        setOutboxPendingCount(localCount + serverPending);
      } else {
        setOutboxPendingCount(localCount);
      }
    } catch {
      setOutboxPendingCount(localCount);
    }
  }, [userId, userModuleAccess, isOffline, authFetch]);

  const refreshPendingOrdersCount = useCallback(async () => {
    if (
      !userId ||
      isOffline ||
      userModuleAccess === 'HOTSPOT_WIFI' ||
      userModuleAccess === 'MONEY_SERVICES'
    ) {
      setPendingCustomerOrdersCount(0);
      return;
    }
    try {
      const res = await authFetch('/api/business/customer-orders');
      if (!res.ok) return;
      const data = (await res.json()) as {
        orders?: Array<{ id: string; status: string; trackingCode?: string; customerName?: string; totalAmountTzs?: number }>;
      };
      const pendingList = (data.orders || []).filter((o) => o.status === 'PENDING');
      const nextCount = pendingList.length;
      const prevCount = prevPendingOrdersRef.current;
      prevPendingOrdersRef.current = nextCount;
      setPendingCustomerOrdersCount(nextCount);
      if (prevCount !== null && nextCount > prevCount && pendingList[0]) {
        playNewOrderChime();
        setNewOrderToast({
          id: pendingList[0].id,
          trackingCode: pendingList[0].trackingCode,
          customerName: pendingList[0].customerName,
          totalAmountTzs: pendingList[0].totalAmountTzs,
        });
        if (newOrderToastTimerRef.current) window.clearTimeout(newOrderToastTimerRef.current);
        newOrderToastTimerRef.current = window.setTimeout(() => setNewOrderToast(null), 10000);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [userId, userModuleAccess, isOffline, authFetch]);

  const userOrderScopeRef = useRef<{
    hasAccess: boolean;
    isUnrestricted: boolean;
    branchIds: string[];
    businessId: string;
  }>({ hasAccess: false, isUnrestricted: false, branchIds: [], businessId: '' });

  userOrderScopeRef.current = useMemo(() => {
    if (
      !user ||
      user.moduleAccess === 'MONEY_SERVICES' ||
      user.moduleAccess === 'HOTSPOT_WIFI'
    ) {
      return { hasAccess: false, isUnrestricted: false, branchIds: [], businessId: '' };
    }
    if (user.role === 'OWNER') {
      return { hasAccess: true, isUnrestricted: true, branchIds: [], businessId: '' };
    }
    const assigned = Array.isArray(user.assignedBranchIds)
      ? user.assignedBranchIds.filter((b) => b && b !== 'ALL')
      : [];
    const primary = user.branchId && user.branchId !== 'ALL' ? user.branchId : '';
    const bizId = user.businessId && user.businessId !== 'ALL' ? user.businessId : '';
    const branchIds = assigned.length > 0 ? assigned : primary ? [primary] : [];
    const isUnrestricted =
      branchIds.length === 0 &&
      !bizId &&
      (user.role === 'MANAGER' || user.role === 'BUSINESS_MANAGER' || user.role === 'AUDITOR');
    return {
      hasAccess: isUnrestricted || branchIds.length > 0 || Boolean(bizId),
      isUnrestricted,
      branchIds,
      businessId: bizId,
    };
  }, [user]);

  usePublicLiveSocket(
    (ev) => {
      if (!userId || isOffline) return;
      const scope = userOrderScopeRef.current;
      const evBranchIds = Array.isArray(ev.branchIds)
        ? ev.branchIds.filter((x): x is string => typeof x === 'string')
        : typeof ev.branchId === 'string' && ev.branchId
        ? [ev.branchId]
        : [];
      const evBusinessIds = Array.isArray(ev.businessIds)
        ? ev.businessIds.filter((x): x is string => typeof x === 'string')
        : [];
      const isOrderRelevant =
        scope.hasAccess &&
        (scope.isUnrestricted ||
          (scope.branchIds.length > 0
            ? evBranchIds.length === 0 || evBranchIds.some((bid) => scope.branchIds.includes(bid))
            : Boolean(scope.businessId && (evBusinessIds.length === 0 || evBusinessIds.includes(scope.businessId)))));

      if (ev.type === 'order:created') {
        if (!isOrderRelevant) return;
        playNewOrderChime();
        setNewOrderToast({
          id: String(ev.orderId || Date.now()),
          trackingCode: typeof ev.trackingCode === 'string' ? ev.trackingCode : undefined,
          customerName: typeof ev.customerName === 'string' ? ev.customerName : undefined,
          totalAmountTzs: typeof ev.totalAmountTzs === 'number' ? ev.totalAmountTzs : undefined,
        });
        if (newOrderToastTimerRef.current) window.clearTimeout(newOrderToastTimerRef.current);
        newOrderToastTimerRef.current = window.setTimeout(() => setNewOrderToast(null), 10000);
        void refreshPendingOrdersCount();
      } else if (
        ev.type === 'order:updated' ||
        ev.type === 'order:deleted' ||
        ev.type === 'order:expired_cleanup'
      ) {
        if (!scope.hasAccess) return;
        if (ev.type !== 'order:expired_cleanup' && !isOrderRelevant) return;
        void refreshPendingOrdersCount();
        if (ev.type === 'order:updated' && ev.status === 'PROCESSED' && hasBizAccess) {
          void refreshBusinessState();
        }
      } else if (
        (ev.type === 'money:updated' ||
          (ev.type === 'wakala:sms_received' && ev.autoPosted)) &&
        hasMoneyAccess
      ) {
        void refreshServerState();
      }
    },
    Boolean(userId && !isOffline)
  );

  useEffect(() => {
    if (userId && !isOffline) {
      if (hasMoneyAccess) void refreshServerState();
      if (hasBizAccess) void refreshBusinessState();
      void refreshStaffAccounts();
      void refreshOutboxCount();
      void refreshPendingOrdersCount();
    }
  }, [
    userId,
    userRole,
    userModuleAccess,
    userBranchId,
    userBusinessId,
    isOffline,
    hasMoneyAccess,
    hasBizAccess,
    refreshServerState,
    refreshBusinessState,
    refreshStaffAccounts,
    refreshOutboxCount,
    refreshPendingOrdersCount,
  ]);

  // Multi-branch live sync pulse polling
  useEffect(() => {
    if (!userId || isOffline) return;

    const checkPulse = async () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      try {
        const res = await authFetch('/api/sync/pulse');
        if (res.status === 401) {
          clearSessionState();
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          moneyVersion?: number;
          businessVersion?: number;
        };
        const nextMoney = Number(data.moneyVersion || 0);
        const nextBiz = Number(data.businessVersion || 0);
        const prev = syncVersionsRef.current;
        syncVersionsRef.current = {
          moneyVersion: nextMoney,
          businessVersion: nextBiz,
        };
        if (prev) {
          if (nextMoney > prev.moneyVersion && hasMoneyAccess) {
            void refreshServerState();
          }
          if (nextBiz > prev.businessVersion && hasBizAccess) {
            void refreshBusinessState();
          }
        }
      } catch {
        // Ignore transient network poll errors
      }
    };

    void checkPulse();
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void checkPulse();
      }
    }, 60000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkPulse();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    userId,
    isOffline,
    authFetch,
    hasMoneyAccess,
    hasBizAccess,
    refreshServerState,
    refreshBusinessState,
    clearSessionState,
  ]);

  // Combine Money Services ledger with local offline queue (scoped by role)
  const visibleOfflineQueue = useMemo(() => {
    if (!user || !hasMoneyAccess) return [];
    if (user.role === 'OWNER' || user.role === 'AUDITOR') return offlineQueue;
    if (user.role === 'MANAGER') {
      return offlineQueue.filter((t) => t.branchId === user.branchId);
    }
    return offlineQueue.filter(
      (t) => t.branchId === user.branchId && t.userId === user.id
    );
  }, [offlineQueue, user, hasMoneyAccess]);

  const visiblePosOfflineQueue = useMemo(() => {
    if (!user || !hasBizAccess) return [];
    if (user.role === 'OWNER' || user.role === 'AUDITOR') return offlinePosQueue;
    if (user.role === 'BUSINESS_MANAGER') {
      return offlinePosQueue.filter((q) => q.businessId === user.businessId);
    }
    return offlinePosQueue.filter(
      (q) => q.businessId === user.businessId && q.branchId === user.branchId
    );
  }, [offlinePosQueue, user, hasBizAccess]);

  const combinedTransactions = useMemo(() => {
    const serverIds = new Set(
      serverState.transactions.map((t) => t.idempotencyKey)
    );
    const localOnly = visibleOfflineQueue.filter(
      (t) => !serverIds.has(t.idempotencyKey)
    );
    return [...localOnly, ...serverState.transactions];
  }, [visibleOfflineQueue, serverState.transactions]);

  // Calculate all Money Services branch balances automatically
  const balancesByBranch = useMemo<
    Record<string, BranchCalculatedBalances>
  >(() => {
    const map: Record<string, BranchCalculatedBalances> = {};
    for (const branch of serverState.branches) {
      map[branch.id] = computeBranchBalances(
        branch,
        combinedTransactions,
        serverState.floatAdjustments
      );
    }
    return map;
  }, [
    serverState.branches,
    combinedTransactions,
    serverState.floatAdjustments,
  ]);

  const applyAuthenticatedUser = useCallback(
    (
      u: UserAccount,
      options?: { preserveNavigation?: boolean; resetToHome?: boolean }
    ) => {
      setUser(u);
      if (options?.preserveNavigation) {
        return;
      }

      const defaultBizRoute: BusinessRoute = u.role === 'CASHIER' ? 'POS' : 'BIZ_DASHBOARD';
      let defaultModule: AppModule;
      if (
        u.role === 'OWNER' ||
        (u.role === 'AUDITOR' && u.moduleAccess === 'BOTH')
      ) {
        defaultModule = 'OWNER_CONSOLIDATED';
      } else if (u.moduleAccess === 'HOTSPOT_WIFI') {
        defaultModule = 'HOTSPOT_WIFI';
      } else if (u.moduleAccess === 'BUSINESS' || u.role === 'BUSINESS_MANAGER') {
        defaultModule = 'BUSINESS_MANAGEMENT';
      } else {
        defaultModule = 'MONEY_SERVICES';
      }

      // Restore previous screen on page reload / network recovery unless explicit fresh login
      const hashNav = options?.resetToHome ? null : parseNavHash();
      const savedNav = options?.resetToHome ? null : loadPersistedNavState(u.id);

      const targetModule: AppModule =
        hashNav?.module || savedNav?.module || defaultModule;
      const targetMoneyRoute: AppRoute =
        hashNav?.moneyRoute || savedNav?.moneyRoute || 'DASHBOARD';
      const targetBizRoute: BusinessRoute =
        hashNav?.bizRoute || savedNav?.bizRoute || defaultBizRoute;
      const targetBusinessId =
        hashNav?.businessId ||
        savedNav?.selectedBusinessId ||
        u.businessId ||
        '';

      setActiveModule(targetModule);
      setActiveRoute(targetMoneyRoute);
      setActiveBizRoute(targetBizRoute);
      setNavHistory([]);

      if (typeof window !== 'undefined') {
        try {
          const baseHref = window.location.href.split('#')[0];
          const nextHash = buildNavHash({
            module: targetModule,
            moneyRoute: targetMoneyRoute,
            bizRoute: targetBizRoute,
            businessId: targetBusinessId,
          });
          window.history.replaceState(
            {
              ...(window.history.state || {}),
              avalonInternalNav: {
                module: targetModule,
                moneyRoute: targetMoneyRoute,
                bizRoute: targetBizRoute,
                businessId: targetBusinessId,
              },
            },
            '',
            `${baseHref}${nextHash}`
          );
        } catch {
          // Ignore restricted frame errors
        }
      }

      if (savedNav?.selectedBranchId) {
        setSelectedBranchId(savedNav.selectedBranchId);
      } else {
        setSelectedBranchId(
          u.role === 'OWNER' || u.role === 'AUDITOR'
            ? 'ALL'
            : u.branchId || ''
        );
      }

      if (targetBusinessId) {
        setSelectedBusinessId(targetBusinessId);
      }
      const currentBranches = businessBranchesRef.current;
      const userAssignedBizBranch =
        (u.assignedBranchIds && u.assignedBranchIds[0]) ||
        (currentBranches.some((b) => b.id === u.branchId) ? u.branchId : null);

      if (savedNav?.selectedBizBranchId) {
        setSelectedBizBranchId(savedNav.selectedBizBranchId);
      } else {
        setSelectedBizBranchId(
          u.role === 'OWNER' || u.role === 'AUDITOR'
            ? 'ALL'
            : userAssignedBizBranch ||
                currentBranches.find((b) => b.businessId === u.businessId)?.id ||
                ''
        );
      }
    },
    []
  );

  // Hydrate HttpOnly cookie session & runtime mode ONCE on initial load, with true offline continuity fallback
  useEffect(() => {
    let active = true;
    const restoreFromOfflineSnapshot = (
      snap: OfflineSessionSnapshot,
      markOffline = true,
      preserveNavigation = false
    ) => {
      setDemoModeAllowed(snap.demoModeAllowed);
      if (snap.serverState && !moneyStateReadyRef.current) {
        moneyStateReadyRef.current = true;
        setServerState(snap.serverState);
      }
      if (snap.businessState && !bizStateReadyRef.current) {
        bizStateReadyRef.current = true;
        setBusinessState(snap.businessState);
        setBizInitialFetchDone(true);
      }
      applyAuthenticatedUser(snap.user, { preserveNavigation });
      setBootedOfflineSnapshot(markOffline);
      setIsOffline(markOffline);
    };

    const hydrateSession = async () => {
      const snapshot = loadOfflineSnapshot();
      const cachedMode = loadCachedRuntimeMode();
      if (cachedMode && typeof cachedMode.demoModeAllowed === 'boolean') {
        setDemoModeAllowed(cachedMode.demoModeAllowed);
      }

      const validSnapshotUser = Boolean(
        snapshot?.user &&
          typeof snapshot.user.id === 'string' &&
          snapshot.user.id.length > 0 &&
          typeof snapshot.user.role === 'string'
      );

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (validSnapshotUser && snapshot && active) {
          restoreFromOfflineSnapshot(snapshot, true, false);
        }
        if (active) setIsHydratingAuth(false);
        return;
      }

      // Render immediately from cached snapshot if available so Android/mobile opens instantaneously
      const renderedOptimistically = validSnapshotUser;
      if (validSnapshotUser && snapshot && active) {
        restoreFromOfflineSnapshot(snapshot, false, false);
        setIsHydratingAuth(false);
      }

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 10000);
      try {
        const [meRes, modeRes] = await Promise.all([
          fetch('/api/auth/me', {
            credentials: 'include',
            signal: controller.signal,
            headers: {
              'X-Avalon-Client': 'avalon-web',
              'X-Avalon-Device-Id': getOrCreateClientDeviceId(),
            },
          }),
          fetch('/api/auth/runtime-mode', {
            credentials: 'include',
            signal: controller.signal,
          }).catch(() => null),
        ]);
        window.clearTimeout(timeoutId);
        if (!active) return;

        if (modeRes && modeRes.ok) {
          const modeData = (await modeRes.json()) as {
            demoModeAllowed?: boolean;
            bootstrapRequired?: boolean;
          };
          saveCachedRuntimeMode(modeData);
          if (typeof modeData.demoModeAllowed === 'boolean') {
            setDemoModeAllowed(modeData.demoModeAllowed);
          }
        }

        if (meRes.status === 401) {
          clearSessionState();
          return;
        }

        if (meRes.ok) {
          const data = (await meRes.json()) as { user?: UserAccount };
          if (data.user) {
            const sameOptimisticUser =
              renderedOptimistically && snapshot?.user?.id === data.user.id;
            applyAuthenticatedUser(data.user, {
              preserveNavigation: sameOptimisticUser,
            });
            setBootedOfflineSnapshot(false);
            setIsOffline(false);
            return;
          }
        }

        if (!meRes.ok && snapshot?.user) {
          restoreFromOfflineSnapshot(snapshot, true, renderedOptimistically);
        }
      } catch {
        window.clearTimeout(timeoutId);
        if (!active) return;
        if (snapshot?.user) {
          restoreFromOfflineSnapshot(snapshot, true, renderedOptimistically);
        }
      } finally {
        if (active && !renderedOptimistically) {
          setIsHydratingAuth(false);
        }
      }
    };
    void hydrateSession();
    return () => {
      active = false;
    };
  }, [applyAuthenticatedUser, clearSessionState]);

  // Debounced offline continuity snapshot & recovery pack so heavy JSON serialization never blocks touch UI
  useEffect(() => {
    if (!user || isHydratingAuth) return;
    const timer = window.setTimeout(() => {
      const existing = loadOfflineSnapshot();
      const sameUserExisting = existing && existing.user.id === user.id ? existing : null;
      saveOfflineSnapshot({
        user,
        demoModeAllowed,
        serverState:
          hasMoneyAccess && moneyStateReadyRef.current
            ? serverState
            : sameUserExisting?.serverState,
        businessState:
          hasBizAccess && bizStateReadyRef.current
            ? businessState
            : sameUserExisting?.businessState,
        savedAt: new Date().toISOString(),
      });

      if (user.role === 'OWNER') {
        const realBranches = (serverState?.branches || []).filter(
          (b) =>
            !b.id.startsWith('br-kariakoo') &&
            !b.id.startsWith('br-arusha') &&
            !b.id.startsWith('br-mwanza') &&
            !b.id.startsWith('br-dodoma')
        );
        const branchesToSave = demoModeAllowed
          ? serverState?.branches || []
          : realBranches;
        const customStaff = (staffAccounts || []).filter(
          (s) =>
            s.id !== 'usr-owner-01' &&
            !s.id.startsWith('usr-mngr-') &&
            !s.id.startsWith('usr-auditor') &&
            !s.id.startsWith('usr-teller-')
        );
        const staffToSave = demoModeAllowed ? staffAccounts || [] : customStaff;

        saveCompanyRecoveryPack({
          owner: user,
          staffAccounts: staffToSave,
          branches: branchesToSave,
          businesses: businessState?.businesses || [],
          products: businessState?.products || [],
          savedAt: new Date().toISOString(),
        });
      }
    }, 750);
    return () => window.clearTimeout(timer);
  }, [
    user,
    isHydratingAuth,
    demoModeAllowed,
    hasMoneyAccess,
    hasBizAccess,
    serverState,
    businessState,
    staffAccounts,
  ]);

  // Debounced automatic Cloud Vault sync to Firestore whenever Owner's workspace changes
  useEffect(() => {
    if (
      !user ||
      user.role !== 'OWNER' ||
      isHydratingAuth ||
      isOffline ||
      !firebaseAuthReady ||
      !firebaseUser
    ) {
      return;
    }
    if (!moneyStateReadyRef.current && !bizStateReadyRef.current) return;
    const timer = window.setTimeout(() => {
      void syncToCloudVault();
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [
    user,
    isHydratingAuth,
    isOffline,
    firebaseAuthReady,
    firebaseUser,
    staffAccounts,
    serverState,
    businessState,
    syncToCloudVault,
  ]);

  // Re-verify session cookie with server once connectivity returns after an offline boot
  useEffect(() => {
    if (!userId || isOffline || !bootedOfflineSnapshot) return;
    let active = true;
    const revalidateAfterOfflineBoot = async () => {
      try {
        const [meRes, modeRes] = await Promise.all([
          authFetch('/api/auth/me'),
          fetch('/api/auth/runtime-mode', { credentials: 'include' }).catch(() => null),
        ]);
        if (!active) return;
        if (modeRes && modeRes.ok) {
          const modeData = (await modeRes.json()) as {
            demoModeAllowed?: boolean;
            bootstrapRequired?: boolean;
          };
          saveCachedRuntimeMode(modeData);
          if (typeof modeData.demoModeAllowed === 'boolean') {
            setDemoModeAllowed(modeData.demoModeAllowed);
          }
        }
        if (meRes.status === 401) {
          clearSessionState();
          return;
        }
        if (meRes.ok) {
          const data = (await meRes.json()) as { user?: UserAccount };
          if (data.user) {
            setUser(data.user);
          }
          setBootedOfflineSnapshot(false);
        }
      } catch {
        // Server still unreachable; stay offline cleanly without toggling back and forth
        if (active) setIsOffline(true);
      }
    };
    void revalidateAfterOfflineBoot();
    return () => {
      active = false;
    };
  }, [userId, isOffline, bootedOfflineSnapshot, authFetch, clearSessionState]);

  const handleLoginSuccess = (payload: {
    token: string | null;
    user: UserAccount;
  }) => {
    saveCachedRuntimeMode({
      demoModeAllowed,
      bootstrapRequired: false,
    });
    setAuthToken(payload.token);
    setBootedOfflineSnapshot(false);
    moneyStateReadyRef.current = false;
    bizStateReadyRef.current = false;
    setBizInitialFetchDone(false);
    applyAuthenticatedUser(payload.user, { resetToHome: true });
  };

  const handleLogout = async () => {
    if (user && !isOffline) {
      try {
        await authFetch('/api/auth/logout', { method: 'POST' });
      } catch {
        // Ignore network errors on logout
      }
    }
    clearPersistedNavState();
    clearSessionState();
    setAdminModalState({ open: false, tab: 'DEVICES' });
    setActiveRoute('DASHBOARD');
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#nav=')) {
      try {
        window.history.replaceState(
          window.history.state,
          '',
          window.location.href.split('#')[0]
        );
      } catch {
        // Ignore frame errors
      }
    }
  };

  // Unified Sync (Money Services + POS Sales)
  const handleTriggerMoneySync = useCallback(async () => {
    if (!user || isOffline || !hasMoneyAccess) return;
    if (user.role === 'AUDITOR') return;

    const toSync = visibleOfflineQueue.filter(
      (t) => t.syncStatus === 'PENDING_SYNC'
    );
    if (toSync.length === 0) return;

    try {
      const res = await authFetch('/api/sync', {
        method: 'POST',
        body: JSON.stringify({ queue: toSync }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        results: Array<{
          id: string;
          idempotencyKey: string;
          outcome: 'SYNCED' | 'ALREADY_SYNCED' | 'SYNC_FAILED';
          error?: string;
        }>;
        state: AvalonAppState;
      };
      const resultMap = new Map(data.results.map((r) => [r.id, r]));

      setOfflineQueue((prev) =>
        prev.flatMap((item) => {
          const outcome = resultMap.get(item.id);
          if (!outcome) return [item];
          if (
            outcome.outcome === 'SYNCED' ||
            outcome.outcome === 'ALREADY_SYNCED'
          ) {
            return [];
          }
          return [
            {
              ...item,
              syncStatus: 'SYNC_FAILED' as const,
              syncError: outcome.error || 'Synchronization failed on server.',
            },
          ];
        })
      );
      moneyStateReadyRef.current = true;
      setServerState(data.state);
    } catch {
      // Keep items safely in PENDING_SYNC
    }
  }, [user, isOffline, hasMoneyAccess, visibleOfflineQueue, authFetch]);

  const handleTriggerPosSync = useCallback(async () => {
    if (!user || isOffline || !hasBizAccess) return;
    if (user.role === 'AUDITOR') return;

    const toSync = visiblePosOfflineQueue.filter(
      (q) => q.syncStatus === 'PENDING_SYNC'
    );
    if (toSync.length === 0) return;

    try {
      const res = await authFetch('/api/business/sync', {
        method: 'POST',
        body: JSON.stringify({ queue: toSync }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        results: Array<{
          id: string;
          idempotencyKey: string;
          outcome: 'SYNCED' | 'ALREADY_SYNCED' | 'SYNC_FAILED';
          error?: string;
        }>;
        state: BusinessAppState;
      };
      const resultMap = new Map(data.results.map((r) => [r.id, r]));

      setOfflinePosQueue((prev) =>
        prev.flatMap((item) => {
          const outcome = resultMap.get(item.id);
          if (!outcome) return [item];
          if (
            outcome.outcome === 'SYNCED' ||
            outcome.outcome === 'ALREADY_SYNCED'
          ) {
            return [];
          }
          return [
            {
              ...item,
              syncStatus: 'SYNC_FAILED' as const,
              syncError: outcome.error || 'POS offline sync rejected by server.',
            },
          ];
        })
      );
      bizStateReadyRef.current = true;
      setBusinessState(data.state);
    } catch {
      // Keep queued safely
    }
  }, [user, isOffline, hasBizAccess, visiblePosOfflineQueue, authFetch]);

  const handleTriggerSyncAll = useCallback(async () => {
    if (isSyncing || isOffline || !user) return;
    setIsSyncing(true);
    try {
      await Promise.all([handleTriggerMoneySync(), handleTriggerPosSync()]);
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, isOffline, user, handleTriggerMoneySync, handleTriggerPosSync]);

  const lastAutoSyncAttemptRef = useRef<number>(0);

  // Auto-sync Money, POS, and Browser Offline Message queues when returning online
  useEffect(() => {
    if (!isOffline && user && user.role !== 'AUDITOR') {
      const hasPendingMoney = visibleOfflineQueue.some(
        (t) => t.syncStatus === 'PENDING_SYNC'
      );
      const hasPendingPos = visiblePosOfflineQueue.some(
        (q) => q.syncStatus === 'PENDING_SYNC'
      );
      const hasPendingOfflineMsgs = loadLocalOfflineOutbox().length > 0;
      if ((hasPendingMoney || hasPendingPos || hasPendingOfflineMsgs) && !isSyncing) {
        const now = Date.now();
        if (now - lastAutoSyncAttemptRef.current < 15_000) {
          return undefined;
        }
        const timer = window.setTimeout(() => {
          lastAutoSyncAttemptRef.current = Date.now();
          if (hasPendingMoney || hasPendingPos) {
            void handleTriggerSyncAll();
          }
          if (hasPendingOfflineMsgs) {
            void flushLocalOfflineOutbox(authFetch).then(() => refreshOutboxCount());
          }
        }, 650);
        return () => window.clearTimeout(timer);
      }
    }
    return undefined;
  }, [
    isOffline,
    user?.id,
    user?.role,
    visibleOfflineQueue,
    visiblePosOfflineQueue,
    isSyncing,
    handleTriggerSyncAll,
    authFetch,
    refreshOutboxCount,
  ]);

  const handleSendDirectMessage = useCallback(
    async (payload: DirectMessagePayload) => {
      const res = await sendDirectMessage(authFetch, isOffline, payload);
      void refreshOutboxCount();
      return res;
    },
    [authFetch, isOffline, refreshOutboxCount]
  );

  // =========================================================================
  // MODULE 1 HANDLERS (Preserved 100% intact)
  // =========================================================================
  const handleRecordTransaction = async (payload: {
    branchId: string;
    type: TransactionType;
    provider: ProviderId;
    destinationProvider?: ProviderId;
    amountTzs: number;
    payoutCashTzs?: number;
    estimatedCommissionTzs: number;
    status: 'CONFIRMED' | 'PENDING' | 'FAILED';
    reference: string;
    customerIdentifier: string;
    notes: string;
  }): Promise<{ ok: boolean; error?: string; tx?: Transaction }> => {
    if (!user) return { ok: false, error: 'Not signed in.' };
    if (user.role === 'AUDITOR') {
      return { ok: false, error: 'Auditor accounts are strictly read-only.' };
    }

    const enforcedBranchId =
      user.role === 'OWNER'
        ? payload.branchId
        : user.branchId || payload.branchId;
    const cleanRef = payload.reference.trim().toUpperCase().replace(/\s+/g, '');

    if (
      isDuplicateTransaction(
        combinedTransactions,
        cleanRef,
        payload.provider,
        enforcedBranchId
      )
    ) {
      return {
        ok: false,
        error: `Duplicate transaction blocked: Reference ${cleanRef} already exists for this channel.`,
      };
    }

    const entryId = `tx-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const entryIdemKey = buildIdempotencyKey(
      enforcedBranchId,
      payload.provider,
      cleanRef,
      entryId
    );

    if (isOffline) {
      const offlineTx: Transaction = {
        id: `tx-off-${entryId}`,
        idempotencyKey: entryIdemKey,
        reference: cleanRef,
        branchId: enforcedBranchId,
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        deviceId: user.deviceId,
        type: payload.type,
        provider: payload.provider,
        destinationProvider: payload.destinationProvider,
        amountTzs: payload.amountTzs,
        payoutCashTzs: payload.type === 'LIPA_CASHOUT' ? payload.payoutCashTzs : undefined,
        estimatedCommissionTzs:
          payload.type === 'FLOAT_TRANSFER' ? 0 : payload.estimatedCommissionTzs,
        confirmedProfitTzs: null,
        status: 'PENDING',
        customerIdentifier: payload.customerIdentifier,
        notes: payload.notes,
        createdAt: new Date().toISOString(),
        syncStatus: 'PENDING_SYNC',
      };
      setOfflineQueue((prev) => [offlineTx, ...prev]);
      return { ok: true, tx: offlineTx };
    }

    try {
      const res = await authFetch('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          reference: cleanRef,
          branchId: enforcedBranchId,
          idempotencyKey: entryIdemKey,
        }),
      });
      const data = (await res.json()) as {
        transaction?: Transaction;
        error?: string;
      };
      if (!res.ok || !data.transaction) {
        return {
          ok: false,
          error: data.error || 'Backend rejected transaction.',
        };
      }
      await refreshServerState();
      return { ok: true, tx: data.transaction };
    } catch {
      return {
        ok: false,
        error:
          'Network error reaching backend. Switch to Offline mode to queue locally.',
      };
    }
  };

  const handleScanSmsImage = useCallback(
    async (payload: {
      imageBase64: string;
      mimeType: string;
    }): Promise<{ ok: boolean; scan?: SmsImageScanResponse; error?: string }> => {
      if (isOffline) {
        return {
          ok: false,
          error:
            'Upo Offline: Kamera ya AI inahitaji mtandao. Tumia Bandika SMS (inafanya kazi hata bila mtandao).',
        };
      }
      try {
        const res = await authFetch('/api/ai/scan-sms', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as {
          scan?: SmsImageScanResponse;
          error?: string;
        };
        if (!res.ok || !data.scan) {
          return {
            ok: false,
            error:
              data.error ||
              'Imeshindwa kusoma picha ya SMS. Jaribu picha iliyo wazi zaidi au tumia Bandika SMS.',
          };
        }
        return { ok: true, scan: data.scan };
      } catch {
        return {
          ok: false,
          error:
            'Hitilafu ya mtandao kuwasiliana na server ya AI. Jaribu tena au bandika SMS.',
        };
      }
    },
    [isOffline, authFetch]
  );

  const handleParseSmsTextAI = useCallback(
    async (
      text: string
    ): Promise<{ ok: boolean; scan?: SmsImageScanResponse; error?: string }> => {
      if (isOffline) {
        return {
          ok: false,
          error:
            'Upo Offline: imetumia usomaji wa haraka wa kifaa. Kagua mtandao na namba ya muamala.',
        };
      }
      try {
        const res = await authFetch('/api/ai/parse-sms', {
          method: 'POST',
          body: JSON.stringify({ text }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          scan?: SmsImageScanResponse;
          error?: string;
        };
        if (!res.ok || !data.scan) {
          return {
            ok: false,
            error: data.error || 'AI haikupatikana kwa sasa.',
          };
        }
        return { ok: true, scan: data.scan };
      } catch {
        return {
          ok: false,
          error: 'Hitilafu ya mtandao kuwasiliana na AI.',
        };
      }
    },
    [isOffline, authFetch]
  );

  const handleRetrySyncFailed = async (
    txId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return { ok: false, error: 'Cannot retry sync while offline.' };
    }
    const target = offlineQueue.find((t) => t.id === txId);
    if (!target) return { ok: false, error: 'Offline entry not found.' };

    const retried: Transaction = {
      ...target,
      syncStatus: 'PENDING_SYNC',
      syncError: undefined,
    };

    try {
      const res = await authFetch('/api/sync', {
        method: 'POST',
        body: JSON.stringify({ queue: [retried] }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        const err = errBody.error || `Sync failed with HTTP ${res.status}.`;
        setOfflineQueue((prev) =>
          prev.map((item) =>
            item.id === txId
              ? { ...item, syncStatus: 'SYNC_FAILED', syncError: err }
              : item
          )
        );
        return { ok: false, error: err };
      }

      const data = (await res.json()) as {
        results: Array<{
          id: string;
          outcome: 'SYNCED' | 'ALREADY_SYNCED' | 'SYNC_FAILED';
          error?: string;
        }>;
        state: AvalonAppState;
      };
      const outcome = data.results?.[0];
      if (!outcome || outcome.outcome === 'SYNC_FAILED') {
        const err = outcome?.error || 'Sync retry failed on backend.';
        setOfflineQueue((prev) =>
          prev.map((item) =>
            item.id === txId
              ? { ...item, syncStatus: 'SYNC_FAILED', syncError: err }
              : item
          )
        );
        return { ok: false, error: err };
      }

      setOfflineQueue((prev) => prev.filter((item) => item.id !== txId));
      moneyStateReadyRef.current = true;
      setServerState(data.state);
      return { ok: true };
    } catch {
      const err = 'Network error retrying sync.';
      setOfflineQueue((prev) =>
        prev.map((item) =>
          item.id === txId
            ? { ...item, syncStatus: 'SYNC_FAILED', syncError: err }
            : item
        )
      );
      return { ok: false, error: err };
    }
  };

  const handleUpdateTransactionStatus = async (
    txId: string,
    nextStatus: 'CONFIRMED' | 'FAILED'
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return {
        ok: false,
        error: 'Status changes require online backend verification.',
      };
    }
    try {
      const res = await authFetch(`/api/transactions/${txId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        return { ok: false, error: data.error || 'Failed to update status.' };
      await refreshServerState();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error updating transaction status.' };
    }
  };

  const handleEditNote = async (
    txId: string,
    notes: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return {
        ok: false,
        error: 'Editing notes requires online backend connection.',
      };
    }
    try {
      const res = await authFetch(`/api/transactions/${txId}/note`, {
        method: 'PATCH',
        body: JSON.stringify({ notes }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        return { ok: false, error: data.error || 'Failed to update note.' };
      await refreshServerState();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error updating transaction note.' };
    }
  };

  const handleReverseTransaction = async (
    txId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return { ok: false, error: 'Reversals require online backend validation.' };
    }
    try {
      const res = await authFetch(`/api/transactions/${txId}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        return { ok: false, error: data.error || 'Reversal rejected.' };
      await refreshServerState();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error issuing reversal.' };
    }
  };

  const handleDeleteTransaction = async (
    txId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return { ok: false, error: 'Kufuta muamala kunahitaji intaneti (online).' };
    }
    try {
      const res = await authFetch(`/api/transactions/${txId}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        return { ok: false, error: data.error || 'Delete rejected.' };
      await refreshServerState();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error deleting transaction.' };
    }
  };

  const handleBulkDeleteTransactions = async (
    txIds: string[]
  ): Promise<{ ok: boolean; deletedCount?: number; error?: string }> => {
    if (isOffline) {
      return { ok: false, error: 'Kufuta miamala kunahitaji intaneti (online).' };
    }
    try {
      const res = await authFetch('/api/transactions/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: txIds }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        deletedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Bulk delete rejected.' };
      }
      await refreshServerState();
      return { ok: true, deletedCount: data.deletedCount };
    } catch {
      return { ok: false, error: 'Network error deleting transactions.' };
    }
  };

  const handleAdjustFloat = async (payload: {
    branchId: string;
    target: ProviderId | 'CASH_VAULT';
    direction: 'TOP_UP' | 'REDUCE';
    amountTzs: number;
    reference: string;
    notes: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return { ok: false, error: 'Float adjustments require online backend.' };
    }
    try {
      const res = await authFetch('/api/floats/adjust', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        return { ok: false, error: data.error || 'Adjustment failed.' };
      await refreshServerState();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error applying balance adjustment.' };
    }
  };

  const handleSubmitReconciliation = async (payload: {
    branchId: string;
    actualCashTzs: number;
    actualChannels: Record<ProviderId, number>;
    explanation: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return {
        ok: false,
        error: 'Reconciliation submission requires online backend.',
      };
    }
    try {
      const res = await authFetch('/api/reconciliations', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        return { ok: false, error: data.error || 'Reconciliation failed.' };
      await refreshServerState();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error saving reconciliation.' };
    }
  };

  const handleReconcileCommissions = async (
    branchScope: string
  ): Promise<{
    ok: boolean;
    settledCount?: number;
    settledTotalTzs?: number;
    error?: string;
  }> => {
    if (isOffline) {
      return {
        ok: false,
        error: 'Commission settlement requires online backend.',
      };
    }
    try {
      const res = await authFetch('/api/commissions/reconcile', {
        method: 'POST',
        body: JSON.stringify({ branchId: branchScope }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        settledCount?: number;
        settledTotalTzs?: number;
        error?: string;
      };
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || 'Commission settlement failed.',
        };
      }
      await refreshServerState();
      return {
        ok: true,
        settledCount: data.settledCount ?? 0,
        settledTotalTzs: data.settledTotalTzs ?? 0,
      };
    } catch {
      return { ok: false, error: 'Network error settling commissions.' };
    }
  };

  const handleAddBranch = async (payload: {
    name: string;
    code: string;
    region: string;
    address: string;
    managerName: string;
    openingCashTzs: number;
    openingFloats?: Record<ProviderId, number>;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline)
      return {
        ok: false,
        error: 'Creating branches requires online backend.',
      };
    try {
      const res = await authFetch('/api/branches', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        return { ok: false, error: data.error || 'Failed to add branch.' };
      await refreshServerState();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error creating branch.' };
    }
  };

  const handleUpdateBranch = async (
    branchId: string,
    payload: {
      name?: string;
      managerName?: string;
      region?: string;
      address?: string;
      openingCashTzs?: number;
      openingFloats?: Record<ProviderId, number>;
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return { ok: false, error: 'Updating branches requires online backend.' };
    }
    try {
      const res = await authFetch(`/api/branches/${branchId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to update branch.' };
      }
      await refreshServerState();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error updating branch.' };
    }
  };

  const handleDeleteBranch = async (
    branchId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return { ok: false, error: 'Deleting branches requires online backend.' };
    }
    try {
      const res = await authFetch(`/api/branches/${branchId}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to delete branch.' };
      }
      if (selectedBranchId === branchId) {
        setSelectedBranchId('ALL');
      }
      await refreshServerState();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error deleting branch.' };
    }
  };

  const handlePurgeDemoData = async (): Promise<{
    ok: boolean;
    error?: string;
    summary?: {
      removedDemoUsers: number;
      removedDemoBranches: number;
      removedDemoBusinesses: number;
    };
  }> => {
    if (isOffline) {
      return { ok: false, error: 'Clearing demo data requires online backend.' };
    }
    try {
      const res = await authFetch('/api/admin/purge-demo-data', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        summary?: {
          removedDemoUsers: number;
          removedDemoBranches: number;
          removedDemoBusinesses: number;
        };
      };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to clear demo data.' };
      }
      setDemoModeAllowed(false);
      saveCachedRuntimeMode({ demoModeAllowed: false, bootstrapRequired: false });
      setSelectedBranchId('ALL');
      setSelectedBizBranchId('ALL');
      setOfflineQueue([]);
      setOfflinePosQueue([]);
      await Promise.all([
        hasMoneyAccess ? refreshServerState() : Promise.resolve(),
        hasBizAccess ? refreshBusinessState() : Promise.resolve(),
        refreshStaffAccounts(),
      ]);
      if (firebaseUser && user?.role === 'OWNER') {
        await syncToCloudVault();
      }
      return { ok: true, summary: data.summary };
    } catch {
      return { ok: false, error: 'Network error clearing demo data.' };
    }
  };

  const handleFreshStart = async (
    mode: 'MONEY_RESET' | 'FULL_RESET'
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) {
      return { ok: false, error: 'Resetting transactions & balances requires online connection.' };
    }
    try {
      const res = await authFetch('/api/admin/fresh-start', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to reset transactions.' };
      }
      if (mode === 'FULL_RESET') {
        setDemoModeAllowed(false);
        saveCachedRuntimeMode({ demoModeAllowed: false, bootstrapRequired: false });
      }
      setSelectedBranchId('ALL');
      setSelectedBizBranchId('ALL');
      setOfflineQueue([]);
      setOfflinePosQueue([]);
      await Promise.all([
        hasMoneyAccess ? refreshServerState() : Promise.resolve(),
        hasBizAccess ? refreshBusinessState() : Promise.resolve(),
        refreshStaffAccounts(),
      ]);
      if (firebaseUser && user?.role === 'OWNER') {
        await syncToCloudVault();
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error resetting workspace.' };
    }
  };

  const handleExportAudit = (count: number, reportType = 'CSV') => {
    if (!isOffline && user) {
      void authFetch('/api/audit/export', {
        method: 'POST',
        body: JSON.stringify({ count, reportType }),
      }).then(() => refreshServerState());
    }
  };

  const handleResetDemo = async () => {
    if (isOffline) return;
    const res = await authFetch('/api/demo/reset', { method: 'POST' });
    if (res.ok) {
      const data = (await res.json()) as AvalonAppState;
      moneyStateReadyRef.current = true;
      setServerState(data);
      setOfflineQueue([]);
      setOfflinePosQueue([]);
      if (hasBizAccess) await refreshBusinessState();
    }
  };

  // =========================================================================
  // MODULE 2 HANDLERS (Business Management & POS)
  // =========================================================================
  const bizRequest = useCallback(
    async <T,>(
      url: string,
      method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      body?: unknown
    ): Promise<{ ok: boolean; data?: T; error?: string }> => {
      if (isOffline) {
        return { ok: false, error: 'This operation requires an online backend connection.' };
      }
      try {
        const res = await authFetch(url, {
          method,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const data = (await res.json().catch(() => ({}))) as T & { error?: string };
        if (!res.ok) {
          return { ok: false, error: data.error || `Request failed (${res.status}).` };
        }
        await refreshBusinessState();
        return { ok: true, data };
      } catch {
        return { ok: false, error: 'Network error reaching backend.' };
      }
    },
    [isOffline, authFetch, refreshBusinessState]
  );

  const handleCompleteOrHoldPosSale = async (payload: {
    mode: 'COMPLETE' | 'HOLD';
    heldSaleId?: string;
    businessId: string;
    branchId: string;
    terminalId?: string | null;
    shiftId: string | null;
    customerId: string | null;
    ticketName: string;
    priceTier?: 'RETAIL' | 'WHOLESALE';
    items: Array<{
      productId: string;
      variantId: string | null;
      quantity: number;
      modifiers: Array<{ id: string; name: string; priceDeltaTzs: number }>;
      discountType: 'NONE' | 'PERCENT' | 'FIXED';
      discountValue: number;
      serviceStaffUserId?: string | null;
      staffCommissionPct?: number;
    }>;
    receiptDiscountType: 'NONE' | 'PERCENT' | 'FIXED';
    receiptDiscountValue: number;
    payments: Array<{
      method: 'CASH' | 'BANK' | 'MOBILE_MONEY' | 'LOYALTY' | 'CREDIT';
      amountTzs: number;
      reference?: string;
      pointsUsed?: number;
    }>;
    notes: string;
    customerPhone?: string;
    deferAutoWhatsappToClient?: boolean;
  }): Promise<{
    ok: boolean;
    error?: string;
    sale?: PosSale;
    queued?: boolean;
    promoSpinToken?: { promoCode: string; tokenAmountTzs: number } | null;
    autoReceiptQueued?: boolean;
    autoReceiptChannel?: string | null;
    autoWhatsappPending?: boolean;
  }> => {
    if (!user) return { ok: false, error: 'Not signed in.' };

    const idemKey = `pos-${payload.branchId}-${Date.now()}-${Math.floor(
      Math.random() * 100000
    )}`;

    if (isOffline) {
      if (payload.mode === 'HOLD') {
        return {
          ok: false,
          error: 'Holding shared tickets requires online connection; complete offline checkout instead.',
        };
      }
      const queued: QueuedPosSalePayload = {
        id: `qpos-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        idempotencyKey: idemKey,
        businessId: payload.businessId,
        branchId: payload.branchId,
        shiftId: payload.shiftId,
        customerId: payload.customerId,
        ticketName: payload.ticketName || 'Offline Sale',
        priceTier: payload.priceTier || 'RETAIL',
        items: payload.items,
        receiptDiscountType: payload.receiptDiscountType,
        receiptDiscountValue: payload.receiptDiscountValue,
        payments: payload.payments,
        notes: payload.notes,
        createdAt: new Date().toISOString(),
        cashierUserId: user.id,
        cashierName: user.name,
        syncStatus: 'PENDING_SYNC',
      };
      setOfflinePosQueue((prev) => [queued, ...prev]);
      return { ok: true, queued: true };
    }

    const res = await bizRequest<{
      sale: PosSale;
      promoSpinToken?: { promoCode: string; tokenAmountTzs: number } | null;
      autoReceiptQueued?: boolean;
      autoReceiptChannel?: string | null;
      autoWhatsappPending?: boolean;
    }>('/api/business/sales', 'POST', {
      ...payload,
      idempotencyKey: idemKey,
    });
    if (!res.ok) return { ok: false, error: res.error };
    return {
      ok: true,
      sale: res.data?.sale,
      promoSpinToken: res.data?.promoSpinToken ?? null,
      autoReceiptQueued: Boolean(res.data?.autoReceiptQueued),
      autoReceiptChannel: res.data?.autoReceiptChannel ?? null,
      autoWhatsappPending: Boolean(res.data?.autoWhatsappPending),
    };
  };

  const handleRetryFailedPosSale = async (
    queueId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isOffline) return { ok: false, error: 'Go online before retrying sync.' };
    const target = offlinePosQueue.find((q) => q.id === queueId);
    if (!target) return { ok: false, error: 'Offline POS sale not found.' };

    const retried: QueuedPosSalePayload = {
      ...target,
      syncStatus: 'PENDING_SYNC',
      syncError: undefined,
    };

    try {
      const res = await authFetch('/api/business/sync', {
        method: 'POST',
        body: JSON.stringify({ queue: [retried] }),
      });
      if (!res.ok) {
        return { ok: false, error: `Sync retry failed (${res.status}).` };
      }
      const data = (await res.json()) as {
        results: Array<{
          id: string;
          outcome: 'SYNCED' | 'ALREADY_SYNCED' | 'SYNC_FAILED';
          error?: string;
        }>;
        state: BusinessAppState;
      };
      const outcome = data.results?.[0];
      if (!outcome || outcome.outcome === 'SYNC_FAILED') {
        const err = outcome?.error || 'POS sync retry failed.';
        setOfflinePosQueue((prev) =>
          prev.map((q) =>
            q.id === queueId ? { ...q, syncStatus: 'SYNC_FAILED', syncError: err } : q
          )
        );
        return { ok: false, error: err };
      }
      setOfflinePosQueue((prev) => prev.filter((q) => q.id !== queueId));
      bizStateReadyRef.current = true;
      setBusinessState(data.state);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error retrying POS sync.' };
    }
  };

  // Enforce safe module & route boundaries (computed before early returns so hooks never change count)
  const safeModule: AppModule = !user
    ? activeModule
    : user.role !== 'OWNER' && user.moduleAccess === 'HOTSPOT_WIFI'
    ? 'HOTSPOT_WIFI'
    : (activeModule === 'EMPLOYMENT_CONTRACTS' || activeModule === 'AVALON_PAY_BLUEPRINT') &&
      user.role !== 'OWNER'
    ? hasBizAccess
      ? 'BUSINESS_MANAGEMENT'
      : 'MONEY_SERVICES'
    : activeModule === 'EMPLOYMENT_CONTRACTS' ||
      activeModule === 'AVALON_PAY_BLUEPRINT' ||
      activeModule === 'HOTSPOT_WIFI' ||
      activeModule === 'MESSAGING_CENTER' ||
      activeModule === 'GPS_CENTER' ||
      activeModule === 'SPIN_COMMUNITY' ||
      activeModule === 'CUSTOMER_ORDERS'
    ? activeModule
    : activeModule === 'OWNER_CONSOLIDATED' &&
      user.role !== 'OWNER' &&
      !(user.role === 'AUDITOR' && user.moduleAccess === 'BOTH')
    ? hasBizAccess
      ? 'BUSINESS_MANAGEMENT'
      : 'MONEY_SERVICES'
    : activeModule === 'MONEY_SERVICES' && !hasMoneyAccess
    ? 'BUSINESS_MANAGEMENT'
    : activeModule === 'BUSINESS_MANAGEMENT' && !hasBizAccess
    ? 'MONEY_SERVICES'
    : activeModule;

  const safeMoneyRoute: AppRoute = !user
    ? activeRoute
    : user.role === 'CASHIER' &&
      (activeRoute === 'BRANCHES' || activeRoute === 'AUDIT')
    ? 'DASHBOARD'
    : user.role === 'AUDITOR' && activeRoute === 'RECORD'
    ? 'DASHBOARD'
    : activeRoute;

  const safeBizRoute: BusinessRoute = !user
    ? activeBizRoute
    : user.role === 'AUDITOR' && activeBizRoute === 'POS'
    ? 'BIZ_DASHBOARD'
    : activeBizRoute;

  // Active Business & Store resolution
  const activeBusiness: Business | null =
    businessState.businesses.find((b) => b.id === selectedBusinessId) ||
    businessState.businesses[0] ||
    null;

  const activeBizBranches = activeBusiness
    ? businessState.branches.filter((br) => br.businessId === activeBusiness.id)
    : [];

  const matchedStaffBizBranchId =
    (user?.branchId && activeBizBranches.some((b) => b.id === user.branchId)
      ? user.branchId
      : null) ||
    user?.assignedBranchIds?.find((id) =>
      activeBizBranches.some((b) => b.id === id)
    ) ||
    activeBizBranches[0]?.id ||
    'ALL';

  const safeBizBranchId =
    selectedBizBranchId !== 'ALL' &&
    activeBizBranches.some((b) => b.id === selectedBizBranchId)
      ? selectedBizBranchId
      : user?.role === 'CASHIER' || user?.role === 'MANAGER'
      ? matchedStaffBizBranchId
      : 'ALL';

  // Persist current module, route, and shop/branch selection on every change
  // so browser reload / poor internet reconnect keeps the user on the exact same page.
  useEffect(() => {
    if (!user || isHydratingAuth || isWifiPortalRoute || isSpinLotteryRoute || showLoginView) {
      return;
    }
    savePersistedNavState({
      userId: user.id,
      module: safeModule,
      moneyRoute: safeMoneyRoute,
      bizRoute: safeBizRoute,
      selectedBranchId,
      selectedBusinessId: activeBusiness?.id || selectedBusinessId,
      selectedBizBranchId,
      updatedAt: new Date().toISOString(),
    });
    if (typeof window !== 'undefined') {
      try {
        const expectedHash = buildNavHash({
          module: safeModule,
          moneyRoute: safeMoneyRoute,
          bizRoute: safeBizRoute,
          businessId: activeBusiness?.id || selectedBusinessId,
        });
        if (window.location.hash !== expectedHash) {
          const baseHref = window.location.href.split('#')[0];
          window.history.replaceState(
            {
              ...(window.history.state || {}),
              avalonInternalNav: {
                module: safeModule,
                moneyRoute: safeMoneyRoute,
                bizRoute: safeBizRoute,
                businessId: activeBusiness?.id || selectedBusinessId,
              },
            },
            '',
            `${baseHref}${expectedHash}`
          );
        }
      } catch {
        // Ignore frame restrictions
      }
    }
  }, [
    user,
    isHydratingAuth,
    isWifiPortalRoute,
    isSpinLotteryRoute,
    showLoginView,
    safeModule,
    safeMoneyRoute,
    safeBizRoute,
    selectedBranchId,
    selectedBusinessId,
    activeBusiness?.id,
    selectedBizBranchId,
  ]);

  if (isWifiPortalRoute) {
    return (
      <>
        <Suspense fallback={<LazyViewFallback fullScreen />}>
          <PublicWifiPortal
            onBackHome={() => {
              setIsWifiPortalRoute(false);
              if (typeof window !== 'undefined') {
                window.history.pushState({}, '', '/');
              }
            }}
          />
        </Suspense>
        <PWAOfflineBanner isOffline={isOffline} />
      </>
    );
  }

  if (isSpinLotteryRoute) {
    return (
      <>
        <Suspense fallback={<LazyViewFallback fullScreen />}>
          <PublicSpinLotteryPage
            onBackHome={() => {
              setIsSpinLotteryRoute(false);
              if (typeof window !== 'undefined') {
                window.history.pushState({}, '', '/');
              }
            }}
            onOpenLogin={() => {
              setIsSpinLotteryRoute(false);
              setShowLoginView(true);
              if (typeof window !== 'undefined') {
                window.history.pushState({}, '', '/login');
              }
            }}
          />
        </Suspense>
        <PWAOfflineBanner isOffline={isOffline} />
      </>
    );
  }

  if (isHydratingAuth && !user) {
    return (
      <div className="min-h-screen bg-royal-950 text-white flex flex-col items-center justify-center p-6 text-center space-y-4">
        <div className="relative">
          <img
            src={avalonEagleLogo}
            alt="AVALON Eagle Emblem"
            className="w-20 h-20 rounded-2xl border-2 border-amber-400/70 shadow-lg object-cover"
          />
          <div className="w-6 h-6 rounded-full border-2 border-amber-400 border-t-transparent animate-spin absolute -bottom-2 -right-2 bg-royal-950" />
        </div>
        <div className="font-display font-bold text-base">
          AVALON BUSINESS MANAGEMENT SYSTEM
        </div>
        <p className="text-xs text-blue-200">Checking authenticated session...</p>
      </div>
    );
  }

  if (!user) {
    if (!showLoginView) {
      return (
        <>
          <Suspense fallback={<LazyViewFallback fullScreen />}>
            <PublicWebsiteLanding
              onLoginSuccess={handleLoginSuccess}
              onOpenLogin={() => {
                setShowLoginView(true);
                if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
                  window.history.pushState({}, '', '/login');
                }
              }}
              onOpenWifiPortal={() => {
                setIsWifiPortalRoute(true);
                if (typeof window !== 'undefined' && window.location.pathname !== '/wifi') {
                  window.history.pushState({}, '', '/wifi');
                }
              }}
              onOpenSpinLottery={() => {
                setIsSpinLotteryRoute(true);
                if (typeof window !== 'undefined' && window.location.pathname !== '/spin') {
                  window.history.pushState({}, '', '/spin');
                }
              }}
            />
          </Suspense>
          <PWAOfflineBanner isOffline={isOffline} />
        </>
      );
    }
    return (
      <>
        <Suspense fallback={<LazyViewFallback fullScreen />}>
          <LoginScreen
            onLoginSuccess={(payload) => {
              if (typeof window !== 'undefined' && window.location.pathname === '/login') {
                window.history.replaceState({}, '', '/');
              }
              handleLoginSuccess(payload);
            }}
            onBackToWebsite={() => {
              setShowLoginView(false);
              if (typeof window !== 'undefined' && window.location.pathname === '/login') {
                window.history.pushState({}, '', '/');
              }
            }}
            onOpenSpinLottery={() => {
              setIsSpinLotteryRoute(true);
              setShowLoginView(false);
              if (typeof window !== 'undefined' && window.location.pathname !== '/spin') {
                window.history.pushState({}, '', '/spin');
              }
            }}
            isOffline={isOffline}
          />
        </Suspense>
        <PWAOfflineBanner isOffline={isOffline} />
      </>
    );
  }

  // Pending & Failed sync counters
  const pendingMoneyCount = combinedTransactions.filter(
    (t) => t.syncStatus === 'PENDING_SYNC'
  ).length;
  const failedMoneyCount = combinedTransactions.filter(
    (t) => t.syncStatus === 'SYNC_FAILED'
  ).length;

  const pendingPosCount = visiblePosOfflineQueue.filter(
    (q) => q.syncStatus === 'PENDING_SYNC'
  ).length;
  const failedPosCount = visiblePosOfflineQueue.filter(
    (q) => q.syncStatus === 'SYNC_FAILED'
  ).length;

  const totalPendingSync = pendingMoneyCount + pendingPosCount;
  const totalFailedSync = failedMoneyCount + failedPosCount;

  const homeSnap = getHomeSnapshot(user);
  const isAtHomeView =
    safeModule === homeSnap.module &&
    (safeModule !== 'MONEY_SERVICES' || safeMoneyRoute === 'DASHBOARD') &&
    (safeModule !== 'BUSINESS_MANAGEMENT' || safeBizRoute === homeSnap.bizRoute);
  const canGoBack = navHistory.length > 0 || !isAtHomeView;
  const previousSnap = navHistory.length > 0 ? navHistory[navHistory.length - 1] : null;
  const backLabel = previousSnap
    ? previousSnap.module === 'OWNER_CONSOLIDATED'
      ? 'Muhtasari Mkuu'
      : previousSnap.module === 'EMPLOYMENT_CONTRACTS'
      ? 'Mikataba ya Ajira'
      : previousSnap.module === 'AVALON_PAY_BLUEPRINT'
      ? 'Avalon Pay (Sandbox)'
      : previousSnap.module === 'HOTSPOT_WIFI'
      ? 'Wi-Fi & Hotspot'
      : previousSnap.module === 'MESSAGING_CENTER'
      ? 'Ujumbe & Risiti'
      : previousSnap.module === 'GPS_CENTER'
      ? 'GPS & Ramani'
      : previousSnap.module === 'SPIN_COMMUNITY'
      ? 'Bahati Nasibu'
      : previousSnap.module === 'CUSTOMER_ORDERS'
      ? 'Oda za Wateja'
      : previousSnap.module === 'MONEY_SERVICES'
      ? previousSnap.moneyRoute
      : previousSnap.bizRoute.replace('BIZ_', '')
    : undefined;

  return (
    <AppShell
      user={user}
      activeModule={safeModule}
      onSelectModule={handleSelectModule}
      branches={serverState.branches}
      selectedBranchId={selectedBranchId}
      onSelectBranch={setSelectedBranchId}
      activeRoute={safeMoneyRoute}
      onNavigate={handleNavigateMoney}
      businesses={businessState.businesses}
      selectedBusinessId={activeBusiness?.id || ''}
      onSelectBusiness={(bizId) => {
        setSelectedBusinessId(bizId);
        setSelectedBizBranchId('ALL');
      }}
      businessBranches={businessState.branches}
      selectedBizBranchId={safeBizBranchId}
      onSelectBizBranch={setSelectedBizBranchId}
      activeBizRoute={safeBizRoute}
      onNavigateBiz={handleNavigateBiz}
      isOffline={isOffline}
      onToggleOffline={() => setIsOffline((prev) => !prev)}
      pendingSyncCount={totalPendingSync}
      failedSyncCount={totalFailedSync}
      isSyncing={isSyncing}
      onTriggerSync={() => void handleTriggerSyncAll()}
      onOpenAdmin={(tab) => setAdminModalState({ open: true, tab })}
      onLogout={() => void handleLogout()}
      demoModeAllowed={demoModeAllowed}
      outboxPendingCount={outboxPendingCount}
      pendingCustomerOrdersCount={pendingCustomerOrdersCount}
      canGoBack={canGoBack}
      onGoBack={handleGoBack}
      backLabel={backLabel}
      onOpenSearch={() => setSearchModalOpen(true)}
      qrModalOpen={qrModalOpen}
      onOpenQrModal={() => setQrModalOpen(true)}
      onCloseQrModal={() => setQrModalOpen(false)}
      playbookModalOpen={playbookModalOpen}
      onOpenPlaybookModal={() => setPlaybookModalOpen(true)}
      onClosePlaybookModal={() => setPlaybookModalOpen(false)}
      onOpenCalculator={() => setCalculatorModalOpen(true)}
      authFetch={authFetch}
    >
      <Suspense fallback={<LazyViewFallback />}>
      {/* EXECUTIVE CONSOLIDATED OVERVIEW */}
      {safeModule === 'OWNER_CONSOLIDATED' && (
        <OwnerConsolidatedView
          user={user}
          moneyState={serverState}
          businessState={businessState}
          demoModeAllowed={demoModeAllowed}
          onSwitchToMoney={(route) => {
            navigateWithHistory({
              module: 'MONEY_SERVICES',
              moneyRoute: route || activeRoute,
            });
          }}
          onSwitchToBusiness={(bizId, route) => {
            setSelectedBizBranchId('ALL');
            navigateWithHistory({
              module: 'BUSINESS_MANAGEMENT',
              businessId: bizId,
              bizRoute: route || activeBizRoute,
            });
          }}
          onSetModule={handleSelectModule}
          onSendDirectMessage={handleSendDirectMessage}
          authFetch={authFetch}
          onOpenLaunchChecklist={() => setAdminModalState({ open: true, tab: 'LAUNCH' })}
        />
      )}

      {/* OWNER-ONLY UNIVERSAL EMPLOYMENT CONTRACTS & LOSS RECOVERY */}
      {safeModule === 'EMPLOYMENT_CONTRACTS' && user.role === 'OWNER' && (
        <EmploymentContractsView
          user={user}
          authFetch={authFetch}
          isOffline={isOffline}
          businesses={businessState.businesses}
          businessBranches={businessState.branches}
          moneyBranches={serverState.branches}
          staffAccounts={staffAccounts}
          onStaffProvisioned={() => void refreshStaffAccounts()}
          onSendDirectMessage={handleSendDirectMessage}
        />
      )}

      {/* OWNER-ONLY 10-YEAR BLUEPRINT & SANDBOX: AVALON-TO-AVALON PAY */}
      {safeModule === 'AVALON_PAY_BLUEPRINT' && user.role === 'OWNER' && (
        <AvalonPayBlueprintView authFetch={authFetch} />
      )}

      {/* MODULE 3: HALOTEL WI-FI HOTSPOT */}
      {safeModule === 'HOTSPOT_WIFI' && (
        <HotspotView
          user={user}
          branches={serverState.branches}
          authFetch={authFetch}
          isOffline={isOffline}
          onOutboxUpdated={() => void refreshOutboxCount()}
        />
      )}

      {/* MODULE 4: DIRECT COMMUNICATIONS & PERSISTENT OUTBOX */}
      {safeModule === 'MESSAGING_CENTER' && (
        <MessagingCenterView
          user={user}
          authFetch={authFetch}
          isOffline={isOffline}
          branches={serverState.branches}
          onOutboxUpdated={() => void refreshOutboxCount()}
          onWakalaPosted={() => {
            if (hasMoneyAccess) void refreshServerState();
          }}
        />
      )}

      {/* MODULE 5: BUILT-IN PRECISION GPS & GIS COMMAND CENTER */}
      {safeModule === 'GPS_CENTER' && (
        <GpsCommandCenterView
          user={user}
          authFetch={authFetch}
          isRealtimeConnected={devicePresence.isRealtimeConnected}
          gpsStatus={devicePresence.gpsStatus}
          lastCoords={devicePresence.lastCoords}
          lastPresenceEventAt={devicePresence.lastPresenceEventAt}
          onRequestGps={devicePresence.requestLocationShare}
          onCaptureHighPrecision={devicePresence.captureHighPrecisionSample}
        />
      )}

      {/* MODULE 6: 5-PLAYER SPINNING WHEEL LOTTERY & PUBLIC COMMUNITY */}
      {safeModule === 'SPIN_COMMUNITY' && (
        <SpinLotteryAdminView
          user={user}
          authFetch={authFetch}
          onOpenPublicSpinPage={() => {
            setIsSpinLotteryRoute(true);
            if (typeof window !== 'undefined' && window.location.pathname !== '/spin') {
              window.history.pushState({}, '', '/spin');
            }
          }}
          onOutboxUpdated={() => void refreshOutboxCount()}
        />
      )}

      {safeModule === 'CUSTOMER_ORDERS' && (
        <CustomerOrdersAdminView
          currentUser={user}
          authFetch={authFetch}
          onOrdersChanged={() => {
            void refreshPendingOrdersCount();
            if (hasBizAccess) void refreshBusinessState();
          }}
        />
      )}

      {/* MODULE 1: MONEY SERVICES (Unchanged behavior) */}
      {safeModule === 'MONEY_SERVICES' && (
        <>
          {safeMoneyRoute === 'DASHBOARD' && (
            <DashboardView
              user={user}
              branches={serverState.branches}
              balancesByBranch={balancesByBranch}
              selectedBranchId={selectedBranchId}
              onSelectBranch={setSelectedBranchId}
              transactions={combinedTransactions}
              reconciliations={serverState.reconciliations}
              onSubmitReconciliation={handleSubmitReconciliation}
              onNavigate={handleNavigateMoney}
              onQuickStartTx={(txType) => {
                setQuickTxType(txType);
                handleNavigateMoney('RECORD');
              }}
              onSendDirectMessage={handleSendDirectMessage}
            />
          )}

          {safeMoneyRoute === 'RECORD' && (
            <TransactionFormView
              user={user}
              branches={serverState.branches}
              balancesByBranch={balancesByBranch}
              selectedBranchId={selectedBranchId}
              existingTransactions={combinedTransactions}
              initialType={quickTxType}
              isOffline={isOffline}
              onRecordTransaction={handleRecordTransaction}
              onScanSmsImage={handleScanSmsImage}
              onParseSmsTextAI={handleParseSmsTextAI}
              onSendDirectMessage={handleSendDirectMessage}
              authFetch={authFetch}
              onWakalaPosted={() => void refreshServerState()}
              onDone={handleGoBack}
            />
          )}

          {safeMoneyRoute === 'LEDGER' && (
            <LedgerView
              user={user}
              branches={serverState.branches}
              selectedBranchId={selectedBranchId}
              transactions={combinedTransactions}
              isOffline={isOffline}
              onUpdateStatus={handleUpdateTransactionStatus}
              onEditNote={handleEditNote}
              onReverseTransaction={handleReverseTransaction}
              onDeleteTransaction={user.role === 'OWNER' ? handleDeleteTransaction : undefined}
              onBulkDeleteTransactions={
                user.role === 'OWNER' ? handleBulkDeleteTransactions : undefined
              }
              onRetrySyncFailed={handleRetrySyncFailed}
              onExportAudit={(count) => handleExportAudit(count, 'Ledger')}
            />
          )}

          {safeMoneyRoute === 'FLOATS' && (
            <FloatManagementView
              user={user}
              branches={serverState.branches}
              balancesByBranch={balancesByBranch}
              selectedBranchId={selectedBranchId}
              transactions={combinedTransactions}
              adjustments={serverState.floatAdjustments}
              onAdjustFloat={handleAdjustFloat}
            />
          )}

          {safeMoneyRoute === 'REPORTS' && (
            <ReportsView
              user={user}
              branches={serverState.branches}
              balancesByBranch={balancesByBranch}
              selectedBranchId={selectedBranchId}
              transactions={combinedTransactions}
              adjustments={serverState.floatAdjustments}
              reconciliations={serverState.reconciliations}
              onSubmitReconciliation={handleSubmitReconciliation}
              onReconcileCommissions={handleReconcileCommissions}
              onExportAudit={handleExportAudit}
              onSendDirectMessage={handleSendDirectMessage}
            />
          )}

          {safeMoneyRoute === 'BRANCHES' && (
            <BranchesView
              user={user}
              branches={serverState.branches}
              balancesByBranch={balancesByBranch}
              staffAccounts={staffAccounts}
              demoModeAllowed={demoModeAllowed}
              onAddBranch={handleAddBranch}
              onUpdateBranch={handleUpdateBranch}
              onDeleteBranch={handleDeleteBranch}
              onPurgeDemoData={handlePurgeDemoData}
              onFreshStart={handleFreshStart}
              onOpenBranchAssets={() => setShowBranchAssetsModal(true)}
            />
          )}

          {safeMoneyRoute === 'AUDIT' && (
            <AuditLogsView
              user={user}
              branches={serverState.branches}
              logs={serverState.auditLogs}
              demoModeAllowed={demoModeAllowed}
              onResetDemo={handleResetDemo}
              authFetch={authFetch}
              securityAlertVersion={devicePresence.securityAlertVersion}
              onStaffUnlocked={() => void refreshStaffAccounts()}
            />
          )}
        </>
      )}

      {/* MODULE 2: BUSINESS MANAGEMENT & POS */}
      {safeModule === 'BUSINESS_MANAGEMENT' && !activeBusiness && !bizInitialFetchDone && !isOffline && (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center shadow-sm">
          <div className="w-10 h-10 border-4 border-royal-200 border-t-royal-800 rounded-full animate-spin mx-auto mb-3" />
          <div className="text-sm font-bold text-royal-950">
            Inapakia ukurasa wa POS na biashara zako...
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Subiri sekunde chache wakati seva inasawazisha taarifa.
          </p>
        </div>
      )}

      {safeModule === 'BUSINESS_MANAGEMENT' && !activeBusiness && (bizInitialFetchDone || isOffline) && (
        <BusinessSettingsView
          user={user}
          business={null}
          branches={[]}
          state={businessState}
          onCreateBusiness={async (p) => {
            const res = await bizRequest<{ business: Business }>(
              '/api/business/businesses',
              'POST',
              p
            );
            return {
              ok: res.ok,
              business: res.data?.business,
              error: res.error,
            };
          }}
          onUpdateBusinessSettings={(bizId, p) =>
            bizRequest(`/api/business/businesses/${bizId}/settings`, 'PATCH', p)
          }
          onCreateBranch={(p) =>
            bizRequest('/api/business/branches', 'POST', p)
          }
          onUpdateBranch={(branchId, p) =>
            bizRequest(`/api/business/branches/${branchId}`, 'PATCH', p)
          }
          onSelectBusiness={(bizId) => {
            setSelectedBusinessId(bizId);
            setSelectedBizBranchId('ALL');
          }}
        />
      )}

      {safeModule === 'BUSINESS_MANAGEMENT' && activeBusiness && (
        <>
          {safeBizRoute === 'BIZ_DASHBOARD' && (
            <BusinessDashboardView
              user={user}
              business={activeBusiness}
              state={businessState}
              selectedBranchId={safeBizBranchId}
              onSelectBranch={setSelectedBizBranchId}
              onNavigate={handleNavigateBiz}
              demoModeAllowed={demoModeAllowed}
              onSendDirectMessage={handleSendDirectMessage}
            />
          )}

          {safeBizRoute === 'POS' && (
            <PosTerminalView
              user={user}
              business={activeBusiness}
              branches={activeBizBranches}
              activeBranchId={safeBizBranchId}
              onSelectBranch={setSelectedBizBranchId}
              state={businessState}
              offlinePosSales={visiblePosOfflineQueue}
              isOffline={isOffline}
              onCompleteOrHoldSale={handleCompleteOrHoldPosSale}
              onCancelHeldTicket={(saleId, reason) =>
                bizRequest(`/api/business/sales/${saleId}/cancel`, 'POST', {
                  reason,
                })
              }
              onRefundSale={async (saleId, payload) => {
                const res = await bizRequest<{ sale: PosSale }>(
                  `/api/business/sales/${saleId}/refund`,
                  'POST',
                  payload
                );
                return { ok: res.ok, error: res.error, sale: res.data?.sale };
              }}
              onRetryOfflineSale={handleRetryFailedPosSale}
              onSendDirectMessage={handleSendDirectMessage}
            />
          )}

          {safeBizRoute === 'PRODUCTS' && (
            <ProductsCatalogView
              user={user}
              business={activeBusiness}
              branches={activeBizBranches}
              selectedBranchId={safeBizBranchId}
              state={businessState}
              onCreateCategory={(p) =>
                bizRequest('/api/business/categories', 'POST', p)
              }
              onDeleteCategory={(catId) =>
                bizRequest(`/api/business/categories/${catId}`, 'DELETE')
              }
              onCreateProduct={(p) =>
                bizRequest('/api/business/products', 'POST', p)
              }
              onUpdateProduct={(id, p) =>
                bizRequest(`/api/business/products/${id}`, 'PATCH', p)
              }
              onSaveBranchPrice={(id, p) =>
                bizRequest(`/api/business/products/${id}/branch-price`, 'PUT', p)
              }
              onDeleteProduct={(id) =>
                bizRequest(`/api/business/products/${id}`, 'DELETE')
              }
              onBulkDeleteProducts={
                user.role === 'OWNER'
                  ? async (p) => {
                      const res = await bizRequest<{ deletedCount: number }>(
                        '/api/business/products/bulk-delete',
                        'POST',
                        p
                      );
                      return {
                        ok: res.ok,
                        deletedCount: res.data?.deletedCount,
                        error: res.error,
                      };
                    }
                  : undefined
              }
              onBulkUpdateProducts={async (p) => {
                const res = await bizRequest<{ updatedCount: number }>(
                  '/api/business/products/bulk',
                  'POST',
                  p
                );
                return {
                  ok: res.ok,
                  updatedCount: res.data?.updatedCount,
                  error: res.error,
                };
              }}
              onImportCsvProducts={async (p) => {
                const res = await bizRequest<{ importedCount: number }>(
                  '/api/business/products/import-csv',
                  'POST',
                  p
                );
                return {
                  ok: res.ok,
                  importedCount: res.data?.importedCount,
                  error: res.error,
                };
              }}
              onAiAutoCatalog={async (p) => {
                const res = await bizRequest<{
                  addedCategories: number;
                  addedProducts: number;
                  businessName?: string;
                }>(
                  '/api/business/ai-auto-catalog',
                  'POST',
                  p
                );
                return {
                  ok: res.ok,
                  addedCategories: res.data?.addedCategories,
                  addedProducts: res.data?.addedProducts,
                  businessName: res.data?.businessName,
                  error: res.error,
                };
              }}
              authFetch={authFetch}
            />
          )}

          {safeBizRoute === 'INVENTORY' && (
            <InventoryControlView
              user={user}
              business={activeBusiness}
              branches={activeBizBranches}
              selectedBranchId={safeBizBranchId}
              onSelectBranch={setSelectedBizBranchId}
              state={businessState}
              onAdjustStock={(p) =>
                bizRequest('/api/business/inventory/adjust', 'POST', p)
              }
              onSubmitStockCount={(p) =>
                bizRequest('/api/business/stock-counts', 'POST', p)
              }
              onCreateTransfer={(p) =>
                bizRequest('/api/business/transfers', 'POST', p)
              }
              onTransitionTransfer={(id, status: StockTransfer['status']) =>
                bizRequest(`/api/business/transfers/${id}/status`, 'POST', {
                  status,
                })
              }
              onOpenBranchAssets={() => setShowBranchAssetsModal(true)}
            />
          )}

          {safeBizRoute === 'PURCHASES' && (
            <PurchasesAndSuppliersView
              user={user}
              business={activeBusiness}
              branches={activeBizBranches}
              selectedBranchId={safeBizBranchId}
              state={businessState}
              onCreateSupplier={(p) =>
                bizRequest('/api/business/suppliers', 'POST', p)
              }
              onCreatePurchaseOrder={(p) =>
                bizRequest('/api/business/purchase-orders', 'POST', p)
              }
              onReceivePurchaseOrder={(poId, p) =>
                bizRequest(`/api/business/purchase-orders/${poId}/receive`, 'POST', p)
              }
              onRecordSupplierPayment={(p) =>
                bizRequest('/api/business/supplier-payments', 'POST', p)
              }
            />
          )}

          {safeBizRoute === 'CUSTOMERS' && (
            <CustomersAndLoyaltyView
              user={user}
              business={activeBusiness}
              state={businessState}
              onCreateCustomer={(p) =>
                bizRequest('/api/business/customers', 'POST', p)
              }
              onUpdateCustomer={(id, p) =>
                bizRequest(`/api/business/customers/${id}`, 'PATCH', p)
              }
              onRepayCredit={async (id, payload) => {
                const res = await bizRequest<{
                  customer?: Customer;
                  repayment?: CustomerCreditRepayment;
                  paidInFull?: boolean;
                  linkedShiftUpdated?: boolean;
                }>(`/api/business/customers/${id}/credit-repay`, 'POST', payload);
                return {
                  ok: res.ok,
                  error: res.error,
                  customer: res.data?.customer,
                  repayment: res.data?.repayment,
                  paidInFull: res.data?.paidInFull,
                  linkedShiftUpdated: res.data?.linkedShiftUpdated,
                };
              }}
              onSendCreditReminder={(id, channel) =>
                bizRequest(`/api/business/customers/${id}/credit-reminder`, 'POST', {
                  channel,
                })
              }
              onBulkCreditReminders={(businessId, channel, overdueOnly) =>
                bizRequest('/api/business/customers/credit-reminders/bulk', 'POST', {
                  businessId,
                  channel,
                  overdueOnly,
                })
              }
              onSendDirectMessage={handleSendDirectMessage}
            />
          )}

          {safeBizRoute === 'STAFF_SHIFTS' && (
            <StaffAndShiftsView
              user={user}
              business={activeBusiness}
              branches={activeBizBranches}
              selectedBranchId={safeBizBranchId}
              onSelectBranch={setSelectedBizBranchId}
              state={businessState}
              onOpenShift={(p) =>
                bizRequest('/api/business/shifts/open', 'POST', p)
              }
              onShiftMovement={(id, p) =>
                bizRequest(`/api/business/shifts/${id}/movement`, 'POST', p)
              }
              onCloseShift={(id, p) =>
                bizRequest(`/api/business/shifts/${id}/close`, 'POST', p)
              }
              onClockEvent={(p) =>
                bizRequest('/api/business/attendance/clock', 'POST', p)
              }
              onCreateEmployee={(p) =>
                bizRequest('/api/business/employees', 'POST', p)
              }
              onUpdateEmployeePermissions={(id, p) =>
                bizRequest(`/api/business/employees/${id}/permissions`, 'PATCH', p)
              }
              onRecordExpense={(p) =>
                bizRequest('/api/business/expenses', 'POST', p)
              }
              onSendDirectMessage={handleSendDirectMessage}
            />
          )}

          {safeBizRoute === 'BIZ_REPORTS' && (
            <BusinessReportsView
              user={user}
              business={activeBusiness}
              branches={activeBizBranches}
              selectedBranchId={safeBizBranchId}
              onSelectBranch={setSelectedBizBranchId}
              state={businessState}
              onExportAudit={(businessId, reportType, count) => {
                if (!isOffline && user) {
                  void authFetch('/api/business/audit/export', {
                    method: 'POST',
                    body: JSON.stringify({ businessId, reportType, count }),
                  }).then(() => refreshBusinessState());
                }
              }}
              onSendDirectMessage={handleSendDirectMessage}
              authFetch={authFetch}
            />
          )}

          {safeBizRoute === 'BIZ_SETTINGS' && (
            <BusinessSettingsView
              user={user}
              business={activeBusiness}
              branches={activeBizBranches}
              state={businessState}
              onCreateBusiness={async (p) => {
                const res = await bizRequest<{ business: Business }>(
                  '/api/business/businesses',
                  'POST',
                  p
                );
                return {
                  ok: res.ok,
                  business: res.data?.business,
                  error: res.error,
                };
              }}
              onUpdateBusinessSettings={(bizId, p) =>
                bizRequest(`/api/business/businesses/${bizId}/settings`, 'PATCH', p)
              }
              onCreateBranch={(p) =>
                bizRequest('/api/business/branches', 'POST', p)
              }
              onUpdateBranch={(branchId, p) =>
                bizRequest(`/api/business/branches/${branchId}`, 'PATCH', p)
              }
              onDeleteBusiness={async (bizId) => {
                const res = await bizRequest(
                  `/api/business/businesses/${bizId}`,
                  'DELETE'
                );
                if (res.ok && selectedBusinessId === bizId) {
                  setSelectedBusinessId('');
                  setSelectedBizBranchId('ALL');
                }
                return res;
              }}
              onDeleteBranch={async (branchId) => {
                const res = await bizRequest(
                  `/api/business/branches/${branchId}`,
                  'DELETE'
                );
                if (res.ok && selectedBizBranchId === branchId) {
                  setSelectedBizBranchId('ALL');
                }
                return res;
              }}
              onSelectBusiness={(bizId) => {
                setSelectedBusinessId(bizId);
                setSelectedBizBranchId('ALL');
              }}
            />
          )}
        </>
      )}
      </Suspense>

      {adminModalState.open && (
        <Suspense fallback={null}>
          <AccountAndAdminModal
        isOpen={adminModalState.open}
        initialTab={adminModalState.tab}
        onClose={() => setAdminModalState((prev) => ({ ...prev, open: false }))}
        user={user}
        authFetch={authFetch}
        moneyBranches={serverState.branches}
        businesses={businessState.businesses}
        businessBranches={businessState.branches}
        terminals={businessState.terminals}
        onSelfSessionRevoked={() => {
          clearSessionState();
          setAdminModalState({ open: false, tab: 'DEVICES' });
        }}
        onRefreshStates={async () => {
          await Promise.all([
            hasMoneyAccess ? refreshServerState() : Promise.resolve(),
            hasBizAccess ? refreshBusinessState() : Promise.resolve(),
            refreshStaffAccounts(),
          ]);
        }}
        onUserUpdated={(updated) => setUser(updated)}
        initialStaffAccounts={staffAccounts}
        onStaffAccountsChange={setStaffAccounts}
        firebaseUser={firebaseUser}
        cloudSyncStatus={cloudSyncStatus}
        onConnectGoogleCloud={handleConnectGoogleCloud}
        onManualCloudSync={() => syncToCloudVault()}
        onDisconnectGoogleCloud={handleDisconnectGoogleCloud}
        onFreshStart={handleFreshStart}
        onPurgeDemoData={handlePurgeDemoData}
        isRealtimeConnected={devicePresence.isRealtimeConnected}
        gpsStatus={devicePresence.gpsStatus}
        lastCoords={devicePresence.lastCoords}
        lastLocationError={devicePresence.lastLocationError}
        lastPresenceEventAt={devicePresence.lastPresenceEventAt}
        onRequestGps={devicePresence.requestLocationShare}
        onTestAlarmSound={devicePresence.testAlarmSound}
        pushStatus={devicePresence.pushStatus}
        onEnableBackgroundAlarms={devicePresence.enableBackgroundAlarms}
        onOpenGpsCenter={() => {
          setAdminModalState((prev) => ({ ...prev, open: false }));
          handleSelectModule('GPS_CENTER');
        }}
        onOpenBranchAssets={() => setShowBranchAssetsModal(true)}
        onLaunchAction={(target) => {
          setAdminModalState((prev) => ({ ...prev, open: false }));
          const targetBiz =
            businessState.businesses.find((b) => !b.id.startsWith('biz-')) ||
            businessState.businesses[0];
          if (target === 'OPEN_CONTRACTS') {
            handleSelectModule('EMPLOYMENT_CONTRACTS');
          } else if (target === 'OPEN_MONEY_BRANCHES') {
            navigateWithHistory({ module: 'MONEY_SERVICES', moneyRoute: 'BRANCHES' });
          } else if (target === 'OPEN_MESSAGING') {
            handleSelectModule('MESSAGING_CENTER');
          } else if (target === 'OPEN_PRINT_WATCHER') {
            const statBiz =
              businessState.businesses.find((b) => b.industry === 'STATIONERY') || targetBiz;
            if (statBiz) {
              saveUiSubState(`biz_reports_ui:${user.id}:${statBiz.id}`, {
                reportTab: 'PRINT_WATCHER',
              });
              setSelectedBizBranchId('ALL');
              navigateWithHistory({
                module: 'BUSINESS_MANAGEMENT',
                businessId: statBiz.id,
                bizRoute: 'BIZ_REPORTS',
              });
            }
          } else if (target === 'OPEN_BUSINESS_PRODUCTS') {
            if (targetBiz) {
              setSelectedBizBranchId('ALL');
              navigateWithHistory({
                module: 'BUSINESS_MANAGEMENT',
                businessId: targetBiz.id,
                bizRoute: 'BIZ_SETTINGS',
              });
            }
          }
        }}
      />
        </Suspense>
      )}
      {!isOffline && devicePresence.activeAlarms.length === 0 && (
        <GpsLocationPromptBar
          gpsStatus={devicePresence.gpsStatus}
          onRequestGps={devicePresence.requestLocationShare}
          pushStatus={devicePresence.pushStatus}
          onEnableBackgroundAlarms={devicePresence.enableBackgroundAlarms}
        />
      )}
      {devicePresence.activeAlarms.length > 0 && (
        <Suspense fallback={null}>
          <DeviceAlarmOverlay
            alarms={devicePresence.activeAlarms}
            onAcknowledge={devicePresence.ackAlarm}
          />
        </Suspense>
      )}
      {user.role === 'OWNER' && devicePresence.latestSecurityAlert && (
        <div className="fixed bottom-4 right-3 sm:right-6 z-50 max-w-sm bg-red-950 text-white border border-red-400/70 rounded-2xl shadow-2xl p-3.5 flex items-start gap-3 no-print">
          <div className="w-9 h-9 rounded-xl bg-red-500 text-white flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <button
            type="button"
            onClick={() => {
              navigateWithHistory({ module: 'MONEY_SERVICES', moneyRoute: 'AUDIT' });
              devicePresence.dismissSecurityAlert();
            }}
            className="flex-1 text-left cursor-pointer min-w-0"
          >
            <div className="font-display font-bold text-xs text-amber-300">
              TAHADHARI YA USALAMA ({devicePresence.latestSecurityAlert.incidentType})
            </div>
            <div className="text-[11px] text-red-100 line-clamp-2 mt-0.5">
              {devicePresence.latestSecurityAlert.summary}
            </div>
            <div className="text-[10px] font-bold text-amber-200 underline mt-1">
              Bonyeza hapa kukagua Kituo cha Ulinzi
            </div>
          </button>
          <button
            type="button"
            aria-label="Funga tahadhari"
            onClick={devicePresence.dismissSecurityAlert}
            className="p-1 rounded-lg hover:bg-white/10 text-red-200 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {newOrderToast && safeModule !== 'CUSTOMER_ORDERS' && (
        <div className="fixed top-16 right-3 sm:right-6 z-40 max-w-xs sm:max-w-sm bg-[#071942] text-white border border-amber-400/50 rounded-2xl shadow-2xl p-3.5 flex items-start gap-3 animate-bounce no-print">
          <div className="w-9 h-9 rounded-xl bg-amber-400 text-[#071942] flex items-center justify-center shrink-0">
            <BellRing className="w-5 h-5" />
          </div>
          <button
            type="button"
            onClick={() => {
              handleSelectModule('CUSTOMER_ORDERS');
              setNewOrderToast(null);
            }}
            className="flex-1 text-left cursor-pointer min-w-0"
          >
            <div className="font-display font-bold text-xs text-amber-300">
              Oda Mpya Imeingia!
            </div>
            <div className="text-[11px] text-blue-100 truncate">
              {newOrderToast.trackingCode ? `${newOrderToast.trackingCode} · ` : ''}
              {newOrderToast.customerName || 'Mteja Mtandaoni'}
              {newOrderToast.totalAmountTzs
                ? ` · ${Math.round(newOrderToast.totalAmountTzs).toLocaleString('en-US')} TZS`
                : ''}
            </div>
            <div className="text-[10px] font-bold text-amber-200 underline mt-0.5">
              Bonyeza hapa kuikagua sasa
            </div>
          </button>
          <button
            type="button"
            aria-label="Funga taarifa"
            onClick={() => setNewOrderToast(null)}
            className="p-1 rounded-lg hover:bg-white/10 text-blue-200 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {searchModalOpen && (
        <Suspense fallback={null}>
          <GlobalSearchModal
        isOpen={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
        user={user}
        moneyState={serverState}
        transactions={combinedTransactions}
        businessState={businessState}
        staffAccounts={staffAccounts}
        onSelectModule={handleSelectModule}
        onNavigateMoney={handleNavigateMoney}
        onSelectMoneyBranch={setSelectedBranchId}
        onSelectBusiness={(bizId) => {
          setSelectedBusinessId(bizId);
          setSelectedBizBranchId('ALL');
        }}
        onSelectBizBranch={setSelectedBizBranchId}
        onNavigateBiz={handleNavigateBiz}
        onOpenAdmin={(tab) => setAdminModalState({ open: true, tab })}
        onOpenQr={() => setQrModalOpen(true)}
        onOpenPlaybook={() => setPlaybookModalOpen(true)}
          />
        </Suspense>
      )}
      {showBranchAssetsModal && (
        <Suspense fallback={null}>
          <BranchAssetsModal
        isOpen={showBranchAssetsModal}
        onClose={() => setShowBranchAssetsModal(false)}
        user={user}
        authFetch={authFetch}
        branches={[
          ...businessState.branches.map((b) => {
            const biz = businessState.businesses.find((x) => x.id === b.businessId);
            return {
              id: b.id,
              name: b.name,
              code: b.code,
              region: b.region,
              groupLabel: biz ? biz.name : 'Store',
            };
          }),
          ...serverState.branches.map((b) => ({
            id: b.id,
            name: b.name,
            code: b.code,
            region: b.region,
            groupLabel: 'Cash Point',
          })),
        ]}
        staffList={staffAccounts}
          />
        </Suspense>
      )}
      {calculatorModalOpen && (
        <Suspense fallback={null}>
          <AvalonSmartCalculatorModal
            isOpen={calculatorModalOpen}
            onClose={() => setCalculatorModalOpen(false)}
            initialTab={(
              safeModule === 'BUSINESS_MANAGEMENT'
                ? 'ITEMS'
                : safeModule === 'MONEY_SERVICES'
                ? 'MIAMALA'
                : 'STANDARD'
            ) as SmartCalcTab}
            products={
              activeBusiness
                ? businessState.products.filter((p) => p.businessId === activeBusiness.id && !p.archived)
                : businessState.products.filter((p) => !p.archived)
            }
            expectedCashTzs={
              safeModule === 'MONEY_SERVICES' && selectedBranchId !== 'ALL'
                ? balancesByBranch[selectedBranchId]?.currentCashTzs
                : undefined
            }
          />
        </Suspense>
      )}
      <PWAOfflineBanner isOffline={isOffline} />
    </AppShell>
  );
}
