import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  MapPin,
  MessageCircle,
  PackageCheck,
  Phone,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Trophy,
  Users,
  Wifi,
} from 'lucide-react';
import avalonEagleLogo from '../assets/avalon-eagle.png';
import { useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';
import { PublicCommunityFeed } from './PublicCommunityFeed';
import { PublicStorefrontModal } from './PublicStorefrontModal';
import { PublicOrderTrackerModal } from './PublicOrderTrackerModal';
import { BankAndMobilePaymentHub } from './BankAndMobilePaymentHub';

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
  onOpenWifiPortal?: () => void;
  onOpenSpinLottery?: () => void;
}

export const PublicWebsiteLanding: React.FC<PublicWebsiteLandingProps> = ({
  onOpenLogin,
  onOpenWifiPortal,
  onOpenSpinLottery,
}) => {
  const { lang, setLang, t } = useLanguage();
  const [liveProfile, setLiveProfile] = useState<PublicProfileData | null>(null);
  const [showStorefrontModal, setShowStorefrontModal] = useState<boolean>(false);
  const [showOrderTrackerModal, setShowOrderTrackerModal] = useState<boolean>(false);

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

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      {/* Top Navbar */}
      <nav className="sticky top-0 z-30 bg-[#071942] text-white border-b border-amber-400/20 px-4 sm:px-[5%] py-3.5">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={avalonEagleLogo}
              alt="AVALON Eagle Emblem"
              className="w-9 h-9 rounded-xl border border-amber-400/60 object-cover shrink-0"
            />
            <span className="font-display font-extrabold text-amber-400 text-sm sm:text-base tracking-wide truncate">
              AVALON SYSTEM
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href="#jamii"
              className="hidden md:inline-flex min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 text-amber-300" />
              <span>{t('Maoni ya Wateja', 'Community Chat')}</span>
            </a>

            {onOpenSpinLottery && (
              <button
                type="button"
                onClick={onOpenSpinLottery}
                className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
              >
                <Trophy className="w-3.5 h-3.5 text-amber-300" />
                <span>{t('Cheza Spin', 'Play Spin')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowStorefrontModal(true)}
              className="min-h-[38px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Store className="w-3.5 h-3.5 text-amber-300" />
              <span>{t('Agiza Bidhaa', 'Storefront')}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowOrderTrackerModal(true)}
              className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 border border-amber-400/40 text-amber-300 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <PackageCheck className="w-3.5 h-3.5" />
              <span>{t('Fuatilia Oda', 'Track Order')}</span>
            </button>

            <div className="inline-flex rounded-lg bg-white/10 border border-white/15 p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setLang('sw')}
                className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                  lang === 'sw'
                    ? 'bg-amber-400 text-[#071942]'
                    : 'text-blue-100 hover:text-white'
                }`}
              >
                SW
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                  lang === 'en'
                    ? 'bg-amber-400 text-[#071942]'
                    : 'text-blue-100 hover:text-white'
                }`}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenLogin}
              className="min-h-[38px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <span>{t('Ingia App', 'Open App')}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </nav>

      {/* Hero Section */}
      <section className="bg-gradient-to-br from-[#071942] via-[#0b2459] to-[#081b44] text-white px-4 sm:px-[5%] py-14 sm:py-20">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-amber-400">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t('TANZANIA PLATFORM (TZS)', 'TANZANIA PLATFORM (TZS)')}</span>
            </div>

            <h1 className="font-display text-3xl sm:text-5xl font-extrabold leading-[1.12] tracking-tight">
              {t(
                'Mfumo Mmoja wa Uwakala & Biashara',
                'One Platform for Agency Banking & Business'
              )}
            </h1>

            <p className="text-slate-200 text-sm sm:text-base leading-relaxed max-w-xl">
              {t(
                'Dhibiti miamala ya simu na benki pamoja na mauzo ya duka la dawa, hardware, saluni, stationery, risiti za WhatsApp/SMS na Hotspot Wi-Fi.',
                'Manage mobile money and bank agency transactions alongside pharmacy, hardware, salon, stationery sales, WhatsApp/SMS receipts, and Hotspot Wi-Fi.'
              )}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onOpenLogin}
                className="min-h-[46px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors shadow-lg shadow-amber-500/20"
              >
                <span>{t('Fungua App (Chrome / App)', 'Open App (Chrome / App)')}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              {onOpenSpinLottery && (
                <button
                  type="button"
                  onClick={onOpenSpinLottery}
                  className="min-h-[46px] px-5 rounded-xl bg-white/15 hover:bg-white/25 border border-amber-300/60 text-amber-300 text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Trophy className="w-4 h-4" />
                  <span>{t('Bahati Nasibu (Spin)', 'Spin Lottery')}</span>
                </button>
              )}
              <a
                href="#community-chat"
                className="min-h-[46px] px-5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/30 text-white text-sm font-bold inline-flex items-center gap-2 transition-colors"
              >
                <MessageCircle className="w-4 h-4 text-amber-300" />
                <span>{t('Ukumbi wa Wateja', 'Customer Chat')}</span>
              </a>
              <a
                href="https://wa.me/255613601119"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[46px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center gap-2 transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                <span>{t('Wasiliana WhatsApp', 'Chat on WhatsApp')}</span>
              </a>
            </div>

            <div className="pt-3 text-xs sm:text-sm space-y-1">
              <div className="text-amber-300 font-bold">
                {t('Mmiliki:', 'Owner:')} MERKISEDECK MARCO BANDIHAI
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-200">
                <a
                  href="tel:+255613601119"
                  className="inline-flex items-center gap-1.5 hover:text-amber-300 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5 text-amber-400" />
                  <span className="font-mono">0613 601 119</span>
                </a>
                <a
                  href="tel:+255747401119"
                  className="inline-flex items-center gap-1.5 hover:text-amber-300 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5 text-amber-400" />
                  <span className="font-mono">0747 401 119</span>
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

              <a
                href="#install"
                className="block text-center text-xs font-semibold text-[#071942] hover:underline pt-1"
              >
                {t(
                  'Maelekezo ya Kuweka Kwenye Simu / PC ↓',
                  'How to Install on Phone / PC ↓'
                )}
              </a>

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

      {/* Sectors & Install Guide */}
      <main id="install" className="flex-1 px-4 sm:px-[5%] py-10 sm:py-12">
        <div className="max-w-6xl mx-auto space-y-10">
          {/* Public Customer Community Chatting (Prominent Above Sectors) */}
          <div id="community-chat" className="scroll-mt-20">
            <PublicCommunityFeed />
          </div>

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
            <div className="bg-white rounded-2xl p-5 border border-slate-200 border-t-4 border-t-[#071942] shadow-xs space-y-2">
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

            <div className="bg-white rounded-2xl p-5 border border-slate-200 border-t-4 border-t-[#071942] shadow-xs space-y-2">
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

            <div className="bg-white rounded-2xl p-5 border border-slate-200 border-t-4 border-t-[#071942] shadow-xs space-y-2">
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

            <div className="bg-white rounded-2xl p-5 border border-slate-200 border-t-4 border-t-amber-400 shadow-xs space-y-2">
              <Smartphone className="w-5 h-5 text-amber-600" />
              <h3 className="font-display font-bold text-base text-[#071942]">
                {t('Weka Kwenye Simu / PC', 'Install on Phone / PC')}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {t(
                  'Fungua app kwenye Chrome, bonyeza menyu (⋮), kisha chagua Install app au Add to Home screen.',
                  'Open in Chrome, tap the menu (⋮), then select Install app or Add to Home screen.'
                )}
              </p>
            </div>
          </div>

          {liveProfile &&
            (liveProfile.agencyBranches.length > 0 ||
              liveProfile.businesses.length > 0 ||
              liveProfile.hotspotPlans.length > 0) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
                {(liveProfile.agencyBranches.length > 0 || liveProfile.businesses.length > 0) && (
                  <div className="bg-white rounded-2xl p-6 border border-slate-200 space-y-4">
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
                  <div className="bg-white rounded-2xl p-6 border border-slate-200 space-y-4">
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
                        className="w-full min-h-[42px] rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-400 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Wifi className="w-4 h-4" />
                        <span>{t('Nunua Vocha ya Wi-Fi Sasa', 'Buy Wi-Fi Voucher Now')}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

          {/* Bahati Nasibu (Spinning Wheel Lottery) Promo Card */}
          {onOpenSpinLottery && (
            <div className="rounded-2xl bg-gradient-to-r from-[#071942] via-[#0d2763] to-[#071942] text-white p-6 sm:p-8 border border-amber-400/30 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-300">
                  <Trophy className="w-4 h-4" />
                  <span>{t('BAHATI NASIBU YA SPIN · WATU 5 · SEKUNDE 40', 'AVALON SPIN LOTTERY · 5 PLAYERS · 40 SECONDS')}</span>
                </div>
                <h3 className="font-display text-xl sm:text-2xl font-extrabold">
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
              className="min-h-[44px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 transition-colors"
            >
              <span>{t('Ingia Sasa', 'Sign In Now')}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="bg-[#050f26] text-slate-300 px-4 sm:px-[5%] py-8 text-center text-xs sm:text-sm space-y-2">
        <p>
          <strong className="text-amber-400">AVALON INVESTMENT</strong> &middot; MERKISEDECK MARCO BANDIHAI
        </p>
        <p className="font-mono text-slate-200">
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
      {showStorefrontModal && (
        <PublicStorefrontModal onClose={() => setShowStorefrontModal(false)} />
      )}
      {showOrderTrackerModal && (
        <PublicOrderTrackerModal onClose={() => setShowOrderTrackerModal(false)} />
      )}
    </div>
  );
};
