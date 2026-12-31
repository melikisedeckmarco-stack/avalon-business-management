import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Briefcase,
  Building2,
  Download,
  Fingerprint,
  Home,
  LogIn,
  MapPin,
  Menu,
  MessageCircle,
  PackageCheck,
  Phone,
  QrCode,
  Search,
  ShieldCheck,
  Smartphone,
  Store,
  Trophy,
  UserPlus,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import avalonEagleLogo from '../assets/avalon-eagle.png';
import { useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';
import { PublicCommunityFeed } from './PublicCommunityFeed';
import { PublicStorefrontModal } from './PublicStorefrontModal';
import { PublicOrderTrackerModal } from './PublicOrderTrackerModal';
import { BankAndMobilePaymentHub } from './BankAndMobilePaymentHub';
import { QrCodeBox } from './QrCodeBox';
import { AvalonQrShareModal } from './AvalonQrShareModal';
import { AvalonAnthemControl } from './AvalonAnthemControl';
import { AvalonOfficialSeal } from './AvalonOfficialSeal';
import { PublicSearchModal } from './PublicSearchModal';
import { AvalonBusinessPlaybookModal } from './AvalonBusinessPlaybookModal';
import { PublicJobApplicationModal } from './PublicJobApplicationModal';
import { SeasonalHolidayBanner } from './SeasonalHolidayBanner';
import {
  PublicAvalonPayPreviewModal,
  type AvalonPayPublicModalTab,
} from './PublicAvalonPayPreviewModal';
import { downloadAvalonPlaybookPdf } from '../utils/avalonPlaybookPdf';
import { loadRecentCustomerOrders } from '../utils/customerOrdersStorage';
import { signInWithFingerprintPasskey } from '../utils/webauthnClient';
import type { UserAccount } from '../types';

interface PublicProfileData {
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
  hotspotSupportPhone?: string;
}

interface PublicWebsiteLandingProps {
  onOpenLogin: () => void;
  onLoginSuccess?: (payload: { token: string | null; user: UserAccount }) => void;
  onOpenWifiPortal?: () => void;
  onOpenSpinLottery?: () => void;
}

export const PublicWebsiteLanding: React.FC<PublicWebsiteLandingProps> = ({
  onOpenLogin,
  onLoginSuccess,
  onOpenWifiPortal,
  onOpenSpinLottery,
}) => {
  const { lang, setLang, t } = useLanguage();
  const [liveProfile, setLiveProfile] = useState<PublicProfileData | null>(null);
  const [showStorefrontModal, setShowStorefrontModal] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('shop') === '1' || params.get('open') === 'shop';
  });
  const [storefrontInitialSearch, setStorefrontInitialSearch] = useState<string>('');
  const [storefrontInitialBranchId, setStorefrontInitialBranchId] = useState<string>('');
  const [showPublicSearchModal, setShowPublicSearchModal] = useState<boolean>(false);
  const [showAvalonQrModal, setShowAvalonQrModal] = useState<boolean>(false);
  const [showPlaybookModal, setShowPlaybookModal] = useState<boolean>(false);
  const [showJobApplicationModal, setShowJobApplicationModal] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('jobs') === '1' || params.get('apply') === '1';
  });
  const [isBiometricBusy, setIsBiometricBusy] = useState<boolean>(false);
  const [biometricError, setBiometricError] = useState<string | null>(null);
  const directAvalonUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/` : '/';
  const [initialTrackCode, setInitialTrackCode] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('track')?.trim().toUpperCase() || '';
  });
  const [showOrderTrackerModal, setShowOrderTrackerModal] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(new URLSearchParams(window.location.search).get('track')?.trim());
  });
  const [recentOrdersCount, setRecentOrdersCount] = useState<number>(
    () => loadRecentCustomerOrders().length
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [showAvalonPayPreviewModal, setShowAvalonPayPreviewModal] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('avalon_pay') === '1' || params.get('open') === 'avalon-pay';
  });
  const [avalonPayInitialTab, setAvalonPayInitialTab] =
    useState<AvalonPayPublicModalTab>('OPEN_ACCOUNT');

  const openAvalonPayModal = (tab: AvalonPayPublicModalTab) => {
    setAvalonPayInitialTab(tab);
    setShowAvalonPayPreviewModal(true);
  };

  const handleQuickBiometricLogin = async () => {
    if (isBiometricBusy) return;
    setBiometricError(null);
    setIsBiometricBusy(true);
    try {
      const result = await signInWithFingerprintPasskey();
      if (onLoginSuccess) {
        onLoginSuccess({ token: result.token, user: result.user });
      } else {
        onOpenLogin();
      }
    } catch (err) {
      setBiometricError(
        err instanceof Error
          ? err.message
          : t(
              'Fingerprint / Face ID haijatambuliwa bado. Bonyeza "Fungua Avalon App Sasa" uingie na kusajili.',
              'Fingerprint / Face ID not registered yet. Open the app first to register.'
            )
      );
    } finally {
      setIsBiometricBusy(false);
    }
  };

  const syncRecentOrdersCount = () => {
    setRecentOrdersCount(loadRecentCustomerOrders().length);
  };

  useEffect(() => {
    let active = true;
    void fetch('/api/public/company-profile')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublicProfileData | null) => {
        if (active && data) setLiveProfile(data);
      })
      .catch(() => {
        // Silent fallback to static landing copy
      });
    return () => {
      active = false;
    };
  }, []);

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

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      <div className={showAvalonQrModal || showPlaybookModal ? 'print:hidden flex flex-col flex-1' : 'flex flex-col flex-1'}>
      {/* Clean 3-Zone Top Navbar (zero horizontal overflow on Android & iPhone) */}
      <nav className="sticky top-0 z-30 pt-safe bg-[#071942]/95 backdrop-blur-md text-white border-b border-amber-400/20">
        <div className="max-w-6xl mx-auto h-[52px] sm:h-16 px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              scrollToTop();
            }}
            className="flex items-center gap-2.5 shrink-0 whitespace-nowrap"
          >
            <img
              src={avalonEagleLogo}
              alt="AVALON"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border border-amber-400/60 object-cover shrink-0"
            />
            <span className="font-display font-extrabold text-amber-400 text-sm sm:text-base tracking-wide">
              AVALON
            </span>
          </a>

          {/* Zone 2: Clean Desktop Navigation Links (typography + hover underline) */}
          <div className="hidden md:flex items-center gap-6 text-sm font-medium text-blue-100">
            <button
              type="button"
              onClick={() => setShowStorefrontModal(true)}
              className="hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer underline-offset-4 hover:underline"
            >
              {t('Agiza Bidhaa', 'Storefront')}
            </button>
            <button
              type="button"
              onClick={() => setShowOrderTrackerModal(true)}
              className="hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer underline-offset-4 hover:underline"
            >
              {t('Fuatilia Oda', 'Track Order')}
            </button>
            {onOpenSpinLottery && (
              <button
                type="button"
                onClick={onOpenSpinLottery}
                className="hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer underline-offset-4 hover:underline"
              >
                {t('Cheza Spin', 'Spin Game')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowJobApplicationModal(true)}
              className="hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer underline-offset-4 hover:underline"
            >
              {t('Omba Kazi', 'Jobs')}
            </button>
            <a
              href="#community-chat"
              className="hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline"
            >
              {t('Ukumbi', 'Community')}
            </a>
            <button
              type="button"
              onClick={() => openAvalonPayModal('OPEN_ACCOUNT')}
              className="text-amber-300 hover:text-amber-200 font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer underline-offset-4 hover:underline"
            >
              {t('Avalon Pay · Akaunti', 'Avalon Pay')}
            </button>
            <a
              href="#malipo"
              className="hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline"
            >
              {t('Malipo', 'Payments')}
            </a>
          </div>

          {/* Zone 3: Single Primary Action (+ mobile menu trigger) */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenLogin}
              className="min-h-[38px] px-3.5 sm:px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <span>{t('Ingia App', 'Open App')}</span>
              <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t('Fungua menyu', 'Open menu')}
              className="md:hidden min-h-[40px] min-w-[40px] -mr-1 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
        </div>
      </nav>

      {/* Auto-scheduled Tanzania National & Religious Holiday Banner */}
      <SeasonalHolidayBanner />

      {/* Hero Section */}
      <section
        id="top"
        className="bg-gradient-to-br from-[#071942] via-[#0b2459] to-[#081b44] text-white px-4 sm:px-6 pt-10 pb-12 sm:pt-16 sm:pb-20"
      >
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-5">
            <p className="text-xs font-bold tracking-[0.14em] text-amber-400">
              {t('Tanzania · TZS', 'Tanzania · TZS')}
            </p>

            <h1 className="font-display text-3xl sm:text-5xl font-extrabold leading-[1.12] tracking-tight text-balance">
              {t(
                'Maduka ya Kisasa, Huduma za Kifedha & Kidigitali',
                'Modern Stores, Financial & Digital Services'
              )}
            </h1>

            <p className="text-slate-200 text-sm sm:text-base leading-relaxed max-w-xl">
              {t(
                'Agiza bidhaa mtandaoni au simamia mauzo, miamala na Wi-Fi kwa urahisi.',
                'Order products online or manage sales, cash floats, and Wi-Fi effortlessly.'
              )}
            </p>

            {/* Primary CTA Pair + Quick Customer Search Trigger */}
            <div className="space-y-3 pt-1">
              <button
                type="button"
                onClick={() => setShowPublicSearchModal(true)}
                className="w-full max-w-md min-h-[46px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-amber-400/40 text-left flex items-center justify-between gap-3 cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-2.5 min-w-0 text-sm text-blue-100">
                  <Search className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="truncate">
                    {t(
                      'Tafuta bidhaa, dawa, Wi-Fi, tawi au oda...',
                      'Search products, Wi-Fi plans, branches or orders...'
                    )}
                  </span>
                </span>
                <span className="text-xs font-bold text-amber-300 whitespace-nowrap shrink-0">
                  {t('Tafuta', 'Search')}
                </span>
              </button>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setStorefrontInitialSearch('');
                    setStorefrontInitialBranchId('');
                    setShowStorefrontModal(true);
                  }}
                  className="min-h-[48px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-lg shadow-amber-500/20 flex-1 sm:flex-none whitespace-nowrap"
                >
                  <Store className="w-4 h-4 shrink-0" />
                  <span>{t('Agiza Bidhaa Sasa', 'Order Products')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowOrderTrackerModal(true)}
                  className="min-h-[48px] px-5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors flex-1 sm:flex-none whitespace-nowrap"
                >
                  <PackageCheck className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>{t('Fuatilia Oda', 'Track Order')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => openAvalonPayModal('OPEN_ACCOUNT')}
                  className="min-h-[48px] px-5 rounded-xl bg-emerald-600/90 hover:bg-emerald-500 border border-emerald-300/40 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors flex-1 sm:flex-none whitespace-nowrap"
                >
                  <UserPlus className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>{t('Fungua Akaunti (Avalon Pay)', 'Open Avalon Pay Account')}</span>
                </button>
              </div>
            </div>

            <div className="pt-2 text-xs sm:text-sm space-y-1.5">
              <div className="text-amber-300 font-bold">
                {t('Mmiliki:', 'Owner:')} MERKISEDECK MARCO BANDIHAI
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-200">
                <a
                  href="tel:+255613601119"
                  className="inline-flex items-center gap-1.5 hover:text-amber-300 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5 text-amber-400" />
                  <span className="font-mono tabular-nums">0613 601 119</span>
                </a>
                <a
                  href="tel:+255747401119"
                  className="inline-flex items-center gap-1.5 hover:text-amber-300 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5 text-amber-400" />
                  <span className="font-mono tabular-nums">0747 401 119</span>
                </a>
                <a
                  href="https://wa.me/255613601119"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-emerald-300 hover:text-emerald-200 font-semibold transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp</span>
                </a>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="bg-white text-slate-900 rounded-2xl p-6 sm:p-8 shadow-2xl shadow-slate-950/35 max-w-md w-full lg:ml-auto space-y-4">
              <div className="flex items-center gap-3">
                <img
                  src={avalonEagleLogo}
                  alt="AVALON"
                  className="w-12 h-12 rounded-xl border border-amber-300 object-cover shrink-0"
                />
                <div>
                  <h2 className="font-display text-lg font-extrabold text-[#071942]">
                    {t('Ingia Kwenye Mfumo', 'Sign In to System')}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {t(
                      'Mfumo salama wa mtandaoni & offline',
                      'Secure online & offline platform'
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onOpenLogin}
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#071942] hover:bg-[#102a63] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <span>{t('Fungua Avalon App Sasa', 'Open Avalon App Now')}</span>
                <ArrowRight className="w-4 h-4 text-amber-400" />
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isBiometricBusy}
                  onClick={() => void handleQuickBiometricLogin()}
                  className="min-h-[44px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-[#071942] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Fingerprint className={`w-4 h-4 shrink-0 ${isBiometricBusy ? 'animate-pulse' : ''}`} />
                  <span>
                    {isBiometricBusy
                      ? t('Weka Kidole / Uso...', 'Verifying...')
                      : t('Fingerprint / Face ID', 'Fingerprint / Face ID')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowAvalonQrModal(true)}
                  className="min-h-[44px] px-3 rounded-xl border border-amber-400 bg-amber-50 hover:bg-amber-100 text-[#071942] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <QrCode className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>{t('QR Code ya AVALON', 'AVALON QR Code')}</span>
                </button>
              </div>

              {biometricError && (
                <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {biometricError}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                <a
                  href="#install"
                  className="font-semibold text-[#071942] hover:underline"
                >
                  {t('Weka kwenye Simu / PC ↓', 'Install on Phone / PC ↓')}
                </a>
                <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px] font-bold shrink-0">
                  <button
                    type="button"
                    onClick={() => setLang('sw')}
                    className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                      lang === 'sw'
                        ? 'bg-[#071942] text-amber-300'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    SW
                  </button>
                  <button
                    type="button"
                    onClick={() => setLang('en')}
                    className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                      lang === 'en'
                        ? 'bg-[#071942] text-amber-300'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    EN
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center gap-2 text-[11px] text-slate-500">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {t(
                    'Akaunti binafsi za wafanyakazi na usalama wa data',
                    'Individual staff accounts and protected business records'
                  )}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Organized Quick Services Grid (Thumb-friendly 2x2 on phones, 4-col on PC) */}
      <section className="px-4 sm:px-6 -mt-6 relative z-10">
        <div className="max-w-6xl mx-auto grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <button
            type="button"
            onClick={() => setShowStorefrontModal(true)}
            className="bg-white hover:bg-blue-50/60 active:scale-[0.98] rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm text-left flex flex-col gap-2.5 transition-all cursor-pointer"
          >
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <div className="font-display font-bold text-sm sm:text-base text-[#071942]">
                {t('Agiza Bidhaa', 'Order Products')}
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug">
                {t('Chagua duka & bidhaa au dose', 'Pick store, items or dose')}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setShowOrderTrackerModal(true)}
            className="relative bg-white hover:bg-amber-50/60 active:scale-[0.98] rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm text-left flex flex-col gap-2.5 transition-all cursor-pointer"
          >
            {recentOrdersCount > 0 && (
              <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full bg-amber-400 text-[#071942] font-mono font-extrabold text-[10px]">
                {recentOrdersCount} {t('zako', 'saved')}
              </span>
            )}
            <div className="w-10 h-10 rounded-xl bg-[#071942] text-amber-300 flex items-center justify-center shrink-0">
              <PackageCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="font-display font-bold text-sm sm:text-base text-[#071942]">
                {t('Fuatilia Oda', 'Track Order')}
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug">
                {recentOrdersCount > 0
                  ? t(`Oda ${recentOrdersCount} zimehifadhiwa hapa`, `${recentOrdersCount} saved orders`)
                  : t('Kodi ya AV-XXXXXX (saa 72)', 'Code AV-XXXXXX (72h active)')}
              </p>
            </div>
          </button>

          {onOpenSpinLottery ? (
            <button
              type="button"
              onClick={onOpenSpinLottery}
              className="bg-white hover:bg-emerald-50/60 active:scale-[0.98] rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm text-left flex flex-col gap-2.5 transition-all cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Trophy className="w-5 h-5" />
              </div>
              <div>
                <div className="font-display font-bold text-sm sm:text-base text-[#071942]">
                  {t('Cheza Spin', 'Play Spin')}
                </div>
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug">
                  {t('Watu 5 · sekunde 40 · ushindi', '5 players · 40s · instant win')}
                </p>
              </div>
            </button>
          ) : (
            <a
              href="#community-chat"
              className="bg-white hover:bg-emerald-50/60 active:scale-[0.98] rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm text-left flex flex-col gap-2.5 transition-all"
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <div className="font-display font-bold text-sm sm:text-base text-[#071942]">
                  {t('Ukumbi wa Wateja', 'Community Chat')}
                </div>
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug">
                  {t('Maoni & maswali ya moja kwa moja', 'Live feedback & Q&A')}
                </p>
              </div>
            </a>
          )}

          {onOpenWifiPortal ? (
            <button
              type="button"
              onClick={onOpenWifiPortal}
              className="bg-white hover:bg-amber-50/60 active:scale-[0.98] rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm text-left flex flex-col gap-2.5 transition-all cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#071942] flex items-center justify-center shrink-0">
                <Wifi className="w-5 h-5" />
              </div>
              <div>
                <div className="font-display font-bold text-sm sm:text-base text-[#071942]">
                  {t('Wi-Fi Hotspot', 'Wi-Fi Hotspot')}
                </div>
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug">
                  {t('Nunua vocha ya intaneti haraka', 'Buy fast Wi-Fi vouchers')}
                </p>
              </div>
            </button>
          ) : (
            <a
              href="https://wa.me/255613601119"
              target="_blank"
              rel="noopener noreferrer"
              className="bg-white hover:bg-emerald-50/60 active:scale-[0.98] rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm text-left flex flex-col gap-2.5 transition-all"
            >
              <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#071942] flex items-center justify-center shrink-0">
                <MessageCircle className="w-5 h-5" />
              </div>
              <div>
                <div className="font-display font-bold text-sm sm:text-base text-[#071942]">
                  {t('WhatsApp Msaada', 'WhatsApp Support')}
                </div>
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug">
                  {t('Wasiliana nasi moja kwa moja', 'Chat with us directly')}
                </p>
              </div>
            </a>
          )}
        </div>
      </section>

      {/* Main Content Sections */}
      <main id="install" className="flex-1 px-4 sm:px-6 py-10 sm:py-12">
        <div className="max-w-6xl mx-auto space-y-10">
          {/* Direct Scannable Avalon QR Card (Top visibility right below Quick Grid) */}
          <section
            id="qr-avalon"
            className="scroll-mt-20 rounded-2xl bg-white p-5 sm:p-7 border-2 border-amber-300/80 shadow-xs flex flex-col sm:flex-row items-center gap-5 sm:gap-7"
          >
            <QrCodeBox
              value={directAvalonUrl}
              size={116}
              caption="AVALON"
            />
            <div className="flex-1 text-center sm:text-left space-y-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-700 uppercase tracking-wider">
                <QrCode className="w-4 h-4" />
                <span>{t('Scan QR ya AVALON Moja kwa Moja', 'Scan Direct AVALON QR')}</span>
              </div>
              <h3 className="font-display text-lg sm:text-xl font-extrabold text-[#071942]">
                {t(
                  'Mtu Akiscan Msimbo Huu Anaenda Moja kwa Moja Kwenye Avalon',
                  'Scan This Code to Open Avalon Immediately'
                )}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-2xl">
                {t(
                  'Elekeza kamera ya simu yoyote kufungua tovuti ya Avalon moja kwa moja, au bonyeza hapa kuchagua QR ya Duka la Bidhaa, Spin, Wi-Fi Hotspot, Login na kupakua bango la kuchapisha.',
                  'Point any smartphone camera here to open Avalon right away, or tap below to generate & print QR posters for Storefront, Spin, Wi-Fi Hotspot, or Login.'
                )}
              </p>
              <div className="pt-1 flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowAvalonQrModal(true)}
                  className="min-h-[44px] px-5 rounded-xl bg-[#071942] hover:bg-[#0d2b6b] text-amber-300 text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <QrCode className="w-4 h-4" />
                  <span>{t('Pakua / Chapisha Bango la QR', 'Download / Print QR Poster')}</span>
                </button>
              </div>
            </div>
          </section>

          {/* Public Job Application Box (Sanduku la Kuomba Kazi) */}
          <section
            id="ajira"
            className="scroll-mt-20 rounded-2xl bg-white p-5 sm:p-7 border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-5"
          >
            <div className="space-y-2.5 max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-extrabold text-amber-700 uppercase tracking-wider">
                <Briefcase className="w-4 h-4 shrink-0" />
                <span>{t('Sanduku la Maombi ya Kazi · AVALON Careers', 'AVALON Job Application Box')}</span>
              </div>
              <h3 className="font-display text-lg sm:text-2xl font-extrabold text-[#071942] leading-snug">
                {t(
                  'Unatafuta Kazi? Fungua Sanduku Hili Ujaze Maombi Moja kwa Moja kwa Mmiliki',
                  'Looking for Work? Open This Box to Apply Directly to the Owner'
                )}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {t(
                  'Jaza taarifa zako binafsi, ujuzi ulionao, anwani kamili ya makazi, picha yako ya uso/passport, picha na namba ya kitambulisho (NIDA au Mpiga Kura) pamoja na taarifa za mdhamini wako. Mmiliki akiridhishwa atakuita kwenye usaili moja kwa moja.',
                  'Submit your profile, skills, residential address, photo, National ID (NIDA) or Voter ID, and guarantor details for direct review and interview invitation.'
                )}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] font-semibold text-slate-700">
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2">
                  1. {t('Taarifa & Anwani', 'Profile & Address')}
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2">
                  2. {t('Ujuzi & Uzoefu', 'Skills & Experience')}
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2">
                  3. {t('NIDA / Mpiga Kura + Picha', 'ID Card + Photo')}
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2">
                  4. {t('Mdhamini Halali', 'Verified Guarantor')}
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowJobApplicationModal(true)}
                className="min-h-[48px] px-6 rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
              >
                <Briefcase className="w-4 h-4 shrink-0" />
                <span>{t('Fungua Sanduku & Omba Kazi', 'Open Box & Apply Now')}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              <span className="text-[11px] text-slate-500 text-center lg:text-right">
                {t('Pia unaweza kufuatilia hali ya ombi lako hapa hapa', 'Also track your application status inside')}
              </span>
            </div>
          </section>

          {/* Future Vision Preview: Avalon Pay (Not Yet Licensed / Informational Only) */}
          <section
            id="avalon-pay"
            className="scroll-mt-20 rounded-2xl bg-white p-5 sm:p-6 border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-5"
          >
            <div className="space-y-2 max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-extrabold text-amber-700 uppercase tracking-wider">
                <ArrowLeftRight className="w-4 h-4 shrink-0" />
                <span>
                  {t(
                    'Avalon Pay · Maono Yajayo (Haijasajiliwa Bado)',
                    'Avalon Pay · Future Preview (Not Yet Licensed)'
                  )}
                </span>
              </div>
              <h3 className="font-display text-lg sm:text-xl font-extrabold text-[#071942] leading-snug">
                {t(
                  'Mtandao wa Kutuma & Kupokea Pesa — Avalon-to-Avalon (Inakuja)',
                  'Avalon-to-Avalon Money Transfer Network (Coming Soon)'
                )}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {t(
                  'Unaweza kufungua akaunti ya majaribio sasa na kuona makadirio ya ada (1,000 / 2,000 / 5,000). Kuweka, kutuma na kutoa pesa bado zimefungwa hadi usajili wa Benki Kuu (BoT) utakapokamilika.',
                  'Open a trial account now and preview planned flat fees (1,000 / 2,000 / 5,000). Deposits, sends, and withdrawals remain locked until BoT licensing completes.'
                )}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openAvalonPayModal('OPEN_ACCOUNT')}
                className="min-h-[46px] px-5 rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span>{t('Fungua Akaunti (Majaribio)', 'Open Trial Account')}</span>
              </button>
              <button
                type="button"
                onClick={() => openAvalonPayModal('MY_ACCOUNT')}
                className="min-h-[42px] px-4 rounded-xl border border-[#071942]/25 bg-amber-50 hover:bg-amber-100 text-[#071942] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5 text-[#071942] shrink-0" />
                <span>{t('Ingia Akaunti / Angalia Salio', 'Log In / Check Balance')}</span>
              </button>
              <button
                type="button"
                onClick={() => openAvalonPayModal('AGENT_PORTAL')}
                className="min-h-[40px] px-4 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <Store className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>{t('Mlango wa Wakala (Till)', 'Agent Portal (Till)')}</span>
              </button>
              <button
                type="button"
                onClick={() => openAvalonPayModal('PREVIEW')}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#071942] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>{t('Tazama Bei & Jaribu Miamala', 'Preview Fees & Actions')}</span>
              </button>
            </div>
          </section>

          {/* Public Customer Community Chatting */}
          <div id="community-chat" className="scroll-mt-20">
            <PublicCommunityFeed />
          </div>

          {/* AVALON Academy: 20M Business Startup Blueprint & Secret Laws PDF */}
          <section
            id="mwongozo-biashara"
            className="scroll-mt-20 rounded-2xl bg-gradient-to-br from-[#071942] via-[#0c2761] to-[#071942] text-white p-5 sm:p-7 border border-amber-400/35 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-5"
          >
            <div className="space-y-2 max-w-2xl">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
                <BookOpen className="w-4 h-4" />
                <span>{t('AVALON ACADEMY · MWONGOZO WA MTAJI (TZS 20M)', 'AVALON ACADEMY · 20M STARTUP BLUEPRINT')}</span>
              </div>
              <h3 className="font-display text-lg sm:text-2xl font-extrabold text-balance leading-snug">
                {t(
                  'Sheria, Hatua 7 & Siri 10 za Kuanzisha Biashara Kutoka Sifuri Hadi Ikajitegemea',
                  '7-Step Roadmap & 10 Unspoken Business Laws From Scratch to Scale'
                )}
              </h3>
              <p className="text-xs sm:text-sm text-blue-100 leading-relaxed">
                {t(
                  'Ushauri halisi kwa vijana na watumishi wanaoanza na mkopo au mtaji wa TZS 20,000,000: mgawanyo wa pesa (25% akiba ya miezi 6, 50% stoki inayozunguka haraka), hatua za ujenzi na PDF kamili ya kuhifadhi kwenye simu.',
                  'Practical playbook for employees and young founders starting with TZS 20,000,000: safe capital split, 7 execution steps, and a downloadable PDF guide.'
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowPlaybookModal(true)}
                className="min-h-[46px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>{t('Soma Mwongozo & Kokotoa', 'Read Playbook & Split')}</span>
              </button>

              <button
                type="button"
                onClick={() => downloadAvalonPlaybookPdf(20_000_000, 'both')}
                className="min-h-[46px] px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-amber-300/40 text-amber-200 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{t('Pakua PDF (SW + EN)', 'Download PDF (SW + EN)')}</span>
              </button>
            </div>
          </section>

          <div className="space-y-4">
            <div>
              <h2 className="font-display text-2xl font-extrabold text-[#071942]">
                {t('Sekta & Jinsi ya Kuweka App', 'Sectors & How to Install')}
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                {t(
                  'Kila biashara na tawi lako vinaunganishwa kwenye akaunti moja ya AVALON.',
                  'All your businesses and branches run inside one AVALON workspace.'
                )}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-2">
                <Building2 className="w-5 h-5 text-[#071942]" />
                <h3 className="font-display font-bold text-base text-[#071942]">
                  {t('Uwakala & Benki', 'Agency & Banking')}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {t(
                    'M-Pesa, Airtel Money, Yas, HaloPesa, CRDB na NMB — pamoja na kusoma SMS kiotomatiki.',
                    'M-Pesa, Airtel Money, Yas, HaloPesa, CRDB and NMB — with smart SMS auto-fill.'
                  )}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-2">
                <Store className="w-5 h-5 text-[#071942]" />
                <h3 className="font-display font-bold text-base text-[#071942]">
                  {t('Duka la Dawa & Hardware', 'Pharmacy & Hardware')}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {t(
                    'Fuatilia stoo, tarehe za mwisho wa dawa, faida, madeni na mauzo ya kila siku.',
                    'Track inventory, medicine expiry dates, profits, debts, and daily sales.'
                  )}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-2">
                <Wifi className="w-5 h-5 text-[#071942]" />
                <h3 className="font-display font-bold text-base text-[#071942]">
                  {t('Saluni, Stationery & Wi-Fi', 'Salon, Stationery & Wi-Fi')}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {t(
                    'Rekodi huduma, kamisheni, hotspot vouchers na risiti za WhatsApp, SMS au Email.',
                    'Record services, commissions, hotspot vouchers, and WhatsApp, SMS, or Email receipts.'
                  )}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-2">
                <Smartphone className="w-5 h-5 text-amber-600" />
                <h3 className="font-display font-bold text-base text-[#071942]">
                  {t('Weka Kwenye Simu / PC', 'Install on Phone / PC')}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {t(
                    'Android (Chrome): bonyeza ⋮ kisha Install app. iPhone (Safari): bonyeza Share kisha Add to Home Screen.',
                    'Android (Chrome): tap ⋮ then Install app. iPhone (Safari): tap Share then Add to Home Screen.'
                  )}
                </p>
              </div>
            </div>
          </div>

          {liveProfile &&
            (liveProfile.agencyBranches.length > 0 ||
              liveProfile.businesses.length > 0 ||
              liveProfile.hotspotPlans.length > 0) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
                {(liveProfile.agencyBranches.length > 0 || liveProfile.businesses.length > 0) && (
                  <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 space-y-4">
                    <div className="flex items-center gap-2">
                      <MapPin className="w-5 h-5 text-[#071942]" />
                      <h3 className="font-display text-lg font-extrabold text-[#071942]">
                        {t('Matawi & Biashara Zetu', 'Our Live Branches & Businesses')}
                      </h3>
                    </div>
                    <div className="space-y-2.5 text-xs">
                      {liveProfile.agencyBranches.map((b, idx) => (
                        <div key={`ab-${idx}`} className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 last:border-0">
                          <div>
                            <div className="font-bold text-[#071942]">{b.name}</div>
                            <div className="text-slate-500">{b.address || b.region}</div>
                          </div>
                          <span className="font-semibold text-amber-700 shrink-0">{t('Wakala', 'Agency')}</span>
                        </div>
                      ))}
                      {liveProfile.businesses.map((biz, idx) => (
                        <div key={`biz-${idx}`} className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 last:border-0">
                          <div>
                            <div className="font-bold text-[#071942]">{biz.name}</div>
                            <div className="text-slate-500">
                              {biz.branches.length > 0
                                ? biz.branches.map((br) => `${br.name}${br.region ? ` (${br.region})` : ''}`).join(' · ')
                                : biz.industry}
                            </div>
                          </div>
                          <span className="font-semibold text-emerald-700 shrink-0">{biz.industry}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {liveProfile.hotspotPlans.length > 0 && (
                  <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 space-y-4">
                    <div className="flex items-center gap-2">
                      <Wifi className="w-5 h-5 text-[#071942]" />
                      <h3 className="font-display text-lg font-extrabold text-[#071942]">
                        {t('Vifurushi vya Wi-Fi Hotspot', 'Wi-Fi Hotspot Plans & Prices')}
                      </h3>
                    </div>
                    <div className="divide-y divide-slate-100 text-xs">
                      {liveProfile.hotspotPlans.map((p, idx) => (
                        <div key={`hp-${idx}`} className="py-2.5 flex items-center justify-between gap-3">
                          <div>
                            <div className="font-bold text-[#071942]">{p.name}</div>
                            <div className="text-slate-500">
                              {p.durationMinutes >= 60
                                ? `${Math.round((p.durationMinutes / 60) * 10) / 10} ${t('saa', 'hrs')}`
                                : `${p.durationMinutes} ${t('dakika', 'min')}`}{' '}
                              · {p.speedLimitMbps} Mbps
                            </div>
                          </div>
                          <div className="font-mono font-extrabold text-sm text-[#071942] tabular-nums">
                            {formatTzs(p.priceTzs)}
                          </div>
                        </div>
                      ))}
                    </div>
                    {onOpenWifiPortal && (
                      <button
                        type="button"
                        onClick={onOpenWifiPortal}
                        className="w-full min-h-[44px] rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-400 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Wifi className="w-4 h-4" />
                        <span>{t('Nunua Vocha ya Wi-Fi Sasa', 'Buy Wi-Fi Voucher Now')}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

          {/* Bahati Nasibu Promo Card */}
          {onOpenSpinLottery && (
            <div className="rounded-2xl bg-gradient-to-r from-[#071942] via-[#0d2763] to-[#071942] text-white p-5 sm:p-8 border border-amber-400/30 flex flex-col md:flex-row md:items-center justify-between gap-5">
              <div className="space-y-2 max-w-2xl">
                <div className="text-xs font-bold text-amber-300">
                  {t('Bahati Nasibu ya Spin · Watu 5 · Sekunde 40', 'Avalon Spin Lottery · 5 Players · 40 Seconds')}
                </div>
                <h3 className="font-display text-xl sm:text-2xl font-extrabold text-balance">
                  {t(
                    'Chagua Kundi 1A–3B (TZS 500 hadi 20,000) — Zungusha Gurudumu Ushinde!',
                    'Choose Group 1A–3B (TZS 500 to 20,000) — Spin the Wheel & Win!'
                  )}
                </h3>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {t(
                    'Watu 5 wenye token zinazolingana wakikamilika kwa muhudumu, gurudumu linazunguka kwa sekunde 40 kwenye jina na namba za wachezaji. Mshindi anapokea 90% ya jumla yote (baada ya makato ya 10%).',
                    'Once 5 players with the same token stake are added by the attendant, the wheel spins for 40 seconds across their names and phone numbers. The winner receives 90% (after 10% service fee).'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenSpinLottery}
                className="min-h-[48px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 transition-colors shadow-lg shadow-amber-500/20"
              >
                <Trophy className="w-4 h-4" />
                <span>{t('Fungua Mchezo wa Spin', 'Open Spin Game')}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Official Bank & Mobile Money Payment Channels */}
          <section
            id="malipo"
            className="scroll-mt-20 rounded-2xl bg-white p-5 sm:p-7 border border-slate-200 shadow-xs"
          >
            <BankAndMobilePaymentHub />
          </section>

          <div className="rounded-2xl bg-[#071942] text-white p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-lg font-extrabold text-amber-400">
                {t('Uko tayari kuanza kazi?', 'Ready to get started?')}
              </h3>
              <p className="text-xs sm:text-sm text-slate-200 mt-1">
                {t(
                  'Bonyeza kuingia kwenye dashibodi ya miamala, POS, ramani ya GPS au kituo cha ujumbe.',
                  'Sign in to access your transactions, POS, GPS command center, or messaging.'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenLogin}
              className="min-h-[46px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 transition-colors"
            >
              <span>{t('Ingia Sasa', 'Sign In Now')}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </main>

      {/* Footer (extra bottom space on mobile so fixed quick bar never overlaps phone numbers) */}
      <footer className="bg-[#050f26] text-slate-300 px-4 sm:px-6 pt-8 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-8 text-center text-xs sm:text-sm space-y-2.5">
        <div className="flex justify-center">
          <AvalonOfficialSeal variant="gold_navy" size={64} className="drop-shadow-md" />
        </div>
        <p>
          <strong className="text-amber-400">AVALON INVESTMENT</strong> &middot; MERKISEDECK MARCO BANDIHAI
        </p>
        <p className="font-mono text-slate-200 tabular-nums">
          {t('Simu:', 'Phone:')}{' '}
          <a href="tel:+255613601119" className="hover:underline">
            0613 601 119
          </a>{' '}
          /{' '}
          <a href="tel:+255747401119" className="hover:underline">
            0747 401 119
          </a>
        </p>
      </footer>

      {/* Mobile Fixed Bottom Thumb Bar (Android & iPhone native-app feel) */}
      <nav
        aria-label={t('Urambazaji wa simu', 'Mobile quick navigation')}
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className={`grid h-14 items-stretch ${onOpenSpinLottery ? 'grid-cols-5' : 'grid-cols-4'}`}>
          <button
            type="button"
            onClick={scrollToTop}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[#071942] font-semibold cursor-pointer"
          >
            <Home className="w-5 h-5" />
            <span className="text-[10px] leading-none">{t('Mwanzo', 'Home')}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowStorefrontModal(true)}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-600 active:text-[#071942] font-medium cursor-pointer"
          >
            <Store className="w-5 h-5" />
            <span className="text-[10px] leading-none">{t('Agiza', 'Shop')}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowOrderTrackerModal(true)}
            className="relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-600 active:text-[#071942] font-medium cursor-pointer"
          >
            <div className="relative flex items-center justify-center">
              <PackageCheck className="w-5 h-5" />
              {recentOrdersCount > 0 && (
                <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-[#071942] font-mono font-bold text-[10px] leading-4 text-center tabular-nums">
                  {recentOrdersCount}
                </span>
              )}
            </div>
            <span className="text-[10px] leading-none">{t('Fuatilia', 'Track')}</span>
          </button>

          {onOpenSpinLottery && (
            <button
              type="button"
              onClick={onOpenSpinLottery}
              className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-600 active:text-[#071942] font-medium cursor-pointer"
            >
              <Trophy className="w-5 h-5" />
              <span className="text-[10px] leading-none">Spin</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenLogin}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[#071942] font-bold cursor-pointer"
          >
            <LogIn className="w-5 h-5" />
            <span className="text-[10px] leading-none">{t('Ingia', 'Sign In')}</span>
          </button>
        </div>
      </nav>

      {/* Mobile Full Menu Bottom Sheet */}
      {mobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={t('Menyu ya AVALON', 'AVALON Menu')}
        >
          <div
            className="absolute inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative bg-white rounded-t-3xl shadow-2xl overflow-hidden pb-safe">
            <div className="pt-2.5 pb-1 flex justify-center">
              <div className="w-10 h-1.5 rounded-full bg-slate-300" />
            </div>

            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img
                  src={avalonEagleLogo}
                  alt="AVALON"
                  className="w-9 h-9 rounded-xl border border-amber-400/60 object-cover"
                />
                <div>
                  <div className="font-display font-extrabold text-sm text-[#071942]">
                    AVALON INVESTMENT
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {t('Chagua huduma unayotaka', 'Select a service')}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={t('Funga menyu', 'Close menu')}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowStorefrontModal(true);
                  }}
                  className="min-h-[52px] px-3 rounded-2xl bg-blue-50 border border-blue-200 text-[#071942] text-xs font-bold flex items-center gap-2.5 cursor-pointer"
                >
                  <Store className="w-5 h-5 text-blue-600 shrink-0" />
                  <span>{t('Agiza Bidhaa', 'Order Products')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowOrderTrackerModal(true);
                  }}
                  className="min-h-[52px] px-3 rounded-2xl bg-amber-50 border border-amber-200 text-[#071942] text-xs font-bold flex items-center gap-2.5 cursor-pointer"
                >
                  <PackageCheck className="w-5 h-5 text-amber-600 shrink-0" />
                  <span>{t('Fuatilia Oda', 'Track Order')}</span>
                </button>

                {onOpenSpinLottery && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenSpinLottery();
                    }}
                    className="min-h-[52px] px-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-[#071942] text-xs font-bold flex items-center gap-2.5 cursor-pointer"
                  >
                    <Trophy className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>{t('Cheza Spin', 'Play Spin')}</span>
                  </button>
                )}

                {onOpenWifiPortal && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenWifiPortal();
                    }}
                    className="min-h-[52px] px-3 rounded-2xl bg-slate-50 border border-slate-200 text-[#071942] text-xs font-bold flex items-center gap-2.5 cursor-pointer"
                  >
                    <Wifi className="w-5 h-5 text-[#071942] shrink-0" />
                    <span>{t('Wi-Fi Hotspot', 'Wi-Fi Hotspot')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowPublicSearchModal(true);
                  }}
                  className="min-h-[48px] px-3 rounded-2xl bg-[#071942] text-amber-300 text-xs font-extrabold flex items-center justify-between gap-2 cursor-pointer col-span-2"
                >
                  <span className="flex items-center gap-2.5">
                    <Search className="w-4 h-4 shrink-0" />
                    <span>{t('Tafuta Bidhaa, Huduma au Oda', 'Search Products, Services or Orders')}</span>
                  </span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowAvalonQrModal(true);
                  }}
                  className="min-h-[52px] px-3 rounded-2xl bg-amber-50 border border-amber-300 text-[#071942] text-xs font-bold flex items-center gap-2.5 cursor-pointer col-span-2"
                >
                  <QrCode className="w-5 h-5 text-amber-700 shrink-0" />
                  <span>{t('QR Code ya AVALON (Scan / Pakua Bango)', 'AVALON QR Code (Scan / Poster)')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowJobApplicationModal(true);
                  }}
                  className="min-h-[52px] px-3 rounded-2xl bg-emerald-50 border border-emerald-300 text-[#071942] text-xs font-extrabold flex items-center justify-between gap-2.5 cursor-pointer col-span-2"
                >
                  <span className="flex items-center gap-2.5">
                    <Briefcase className="w-5 h-5 text-emerald-700 shrink-0" />
                    <span>{t('Sanduku la Maombi ya Kazi (Omba Kazi / Fuatilia)', 'Job Application Box (Apply / Track)')}</span>
                  </span>
                  <ArrowRight className="w-4 h-4 text-emerald-700 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAvalonPayModal('OPEN_ACCOUNT');
                  }}
                  className="min-h-[52px] px-3 rounded-2xl bg-amber-50 border border-amber-300 text-[#071942] text-xs font-extrabold flex items-center justify-between gap-2.5 cursor-pointer col-span-2"
                >
                  <span className="flex items-center gap-2.5">
                    <UserPlus className="w-5 h-5 text-[#071942] shrink-0" />
                    <span>{t('Avalon Pay · Fungua Akaunti (Majaribio)', 'Avalon Pay · Open Trial Account')}</span>
                  </span>
                  <ArrowRight className="w-4 h-4 text-amber-700 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowPlaybookModal(true);
                  }}
                  className="min-h-[52px] px-3 rounded-2xl bg-slate-50 border border-slate-200 text-[#071942] text-xs font-bold flex items-center justify-between gap-2.5 cursor-pointer col-span-2"
                >
                  <span className="flex items-center gap-2.5">
                    <BookOpen className="w-5 h-5 text-[#071942] shrink-0" />
                    <span>{t('Mwongozo & Siri za Biashara (20M PDF)', 'Business Playbook & Secrets (PDF)')}</span>
                  </span>
                  <Download className="w-4 h-4 text-amber-700 shrink-0" />
                </button>
              </div>

              <div className="flex flex-col gap-1 border-t border-slate-100 pt-3">
                <a
                  href="#community-chat"
                  onClick={() => setMobileMenuOpen(false)}
                  className="min-h-[44px] px-3 rounded-xl hover:bg-slate-50 flex items-center gap-3 text-sm font-semibold text-slate-800"
                >
                  <Users className="w-4 h-4 text-[#071942]" />
                  <span>{t('Ukumbi wa Wateja', 'Community Chat')}</span>
                </a>
                <a
                  href="#malipo"
                  onClick={() => setMobileMenuOpen(false)}
                  className="min-h-[44px] px-3 rounded-xl hover:bg-slate-50 flex items-center gap-3 text-sm font-semibold text-slate-800"
                >
                  <Building2 className="w-4 h-4 text-[#071942]" />
                  <span>{t('Njia za Malipo (Benki & Simu)', 'Payment Channels')}</span>
                </a>
                <a
                  href="https://wa.me/255613601119"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-3 rounded-xl hover:bg-emerald-50 flex items-center gap-3 text-sm font-semibold text-emerald-700"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{t('Wasiliana WhatsApp', 'Chat on WhatsApp')}</span>
                </a>
              </div>

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100">
                <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setLang('sw')}
                    className={`px-3 py-1.5 rounded-md cursor-pointer ${
                      lang === 'sw' ? 'bg-[#071942] text-amber-300' : 'text-slate-600'
                    }`}
                  >
                    SW
                  </button>
                  <button
                    type="button"
                    onClick={() => setLang('en')}
                    className={`px-3 py-1.5 rounded-md cursor-pointer ${
                      lang === 'en' ? 'bg-[#071942] text-amber-300' : 'text-slate-600'
                    }`}
                  >
                    EN
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenLogin();
                  }}
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#071942] text-amber-300 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{t('Ingia App (Staff)', 'Open Staff App')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showStorefrontModal && (
        <PublicStorefrontModal
          initialSearchQuery={storefrontInitialSearch}
          initialBranchId={storefrontInitialBranchId}
          onClose={() => {
            setShowStorefrontModal(false);
            setStorefrontInitialSearch('');
            setStorefrontInitialBranchId('');
            syncRecentOrdersCount();
            if (typeof window !== 'undefined' && (window.location.search.includes('shop=') || window.location.search.includes('open='))) {
              const url = new URL(window.location.href);
              url.searchParams.delete('shop');
              url.searchParams.delete('open');
              window.history.replaceState({}, '', url.pathname + url.search + url.hash);
            }
          }}
        />
      )}
      {showOrderTrackerModal && (
        <PublicOrderTrackerModal
          initialCode={initialTrackCode}
          onClose={() => {
            setShowOrderTrackerModal(false);
            setInitialTrackCode('');
            syncRecentOrdersCount();
            if (typeof window !== 'undefined' && window.location.search.includes('track=')) {
              const url = new URL(window.location.href);
              url.searchParams.delete('track');
              window.history.replaceState({}, '', url.pathname + url.search + url.hash);
            }
          }}
        />
      )}
      </div>

      {showPublicSearchModal && (
        <PublicSearchModal
          isOpen={showPublicSearchModal}
          onClose={() => setShowPublicSearchModal(false)}
          profile={liveProfile}
          onOpenStorefront={(opts) => {
            setStorefrontInitialSearch(opts?.searchQuery || '');
            setStorefrontInitialBranchId(opts?.branchId || '');
            setShowStorefrontModal(true);
          }}
          onOpenOrderTracker={(code) => {
            if (code) setInitialTrackCode(code);
            setShowOrderTrackerModal(true);
          }}
          onOpenWifiPortal={onOpenWifiPortal}
          onOpenSpinLottery={onOpenSpinLottery}
          onOpenLogin={onOpenLogin}
          onOpenQr={() => setShowAvalonQrModal(true)}
          onOpenPlaybook={() => setShowPlaybookModal(true)}
          onScrollToSection={(sectionId) => {
            document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
          }}
        />
      )}

      {showAvalonQrModal && (
        <AvalonQrShareModal onClose={() => setShowAvalonQrModal(false)} />
      )}
      <AvalonBusinessPlaybookModal
        isOpen={showPlaybookModal}
        onClose={() => setShowPlaybookModal(false)}
      />
      <PublicAvalonPayPreviewModal
        isOpen={showAvalonPayPreviewModal}
        initialTab={avalonPayInitialTab}
        onClose={() => {
          setShowAvalonPayPreviewModal(false);
          if (
            typeof window !== 'undefined' &&
            (window.location.search.includes('avalon_pay=') ||
              window.location.search.includes('open=avalon-pay'))
          ) {
            const url = new URL(window.location.href);
            url.searchParams.delete('avalon_pay');
            url.searchParams.delete('open');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          }
        }}
      />
      <PublicJobApplicationModal
        isOpen={showJobApplicationModal}
        onClose={() => {
          setShowJobApplicationModal(false);
          if (
            typeof window !== 'undefined' &&
            (window.location.search.includes('jobs=') || window.location.search.includes('apply='))
          ) {
            const url = new URL(window.location.href);
            url.searchParams.delete('jobs');
            url.searchParams.delete('apply');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          }
        }}
        branchSuggestions={[
          ...(liveProfile?.agencyBranches.map((b) => `${b.name}${b.region ? ` (${b.region})` : ''}`) || []),
          ...(liveProfile?.businesses.map((biz) => biz.name) || []),
        ]}
      />
      <AvalonAnthemControl variant="corner" hasMobileBottomBar />
    </div>
  );
};
