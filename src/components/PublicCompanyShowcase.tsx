import React from 'react';
import {
  ArrowRight,
  Building2,
  Landmark,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Store,
  UserCheck,
  Wifi,
} from 'lucide-react';
import { LanguageToggle, useLanguage } from '../i18n';
import { formatPhoneForSms, formatPhoneForWhatsApp, formatTzs } from '../utils/formatters';

export interface PublicCompanyProfile {
  companyName: string;
  tagline: string;
  services: string[];
  agencyBranches: Array<{
    name: string;
    region: string;
    address: string;
  }>;
  businesses: Array<{
    name: string;
    industry: string;
    description: string;
    branches: Array<{
      name: string;
      region: string;
      address: string;
    }>;
  }>;
  hotspotPlans?: Array<{
    name: string;
    durationMinutes: number;
    priceTzs: number;
    speedLimitMbps: number;
  }>;
  hotspotSupportPhone?: string | null;
  ownerContact: {
    name: string;
    title: string;
    email: string;
    phone: string | null;
  } | null;
}

interface PublicCompanyShowcaseProps {
  profile: PublicCompanyProfile;
  onGoToSignIn: () => void;
}

export const PublicCompanyShowcase: React.FC<PublicCompanyShowcaseProps> = ({
  profile,
  onGoToSignIn,
}) => {
  const { t } = useLanguage();
  const owner = profile.ownerContact;
  const waPhone = formatPhoneForWhatsApp(owner?.phone);
  const smsPhone = formatPhoneForSms(owner?.phone);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display font-extrabold text-lg tracking-tight text-royal-950 whitespace-nowrap shrink-0"
          >
            {profile.companyName}
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#huduma"
              className="hover:text-royal-950 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Huduma za Wakala
            </a>
            <a
              href="#biashara"
              className="hover:text-royal-950 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Biashara Zetu
            </a>
            <a
              href="#hotspot"
              className="hover:text-royal-950 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Wi-Fi Hotspot
            </a>
            <a
              href="#matawi"
              className="hover:text-royal-950 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Matawi
            </a>
            <a
              href="#mawasiliano"
              className="hover:text-royal-950 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Mawasiliano
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <LanguageToggle compact />
            <button
              type="button"
              onClick={onGoToSignIn}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>{t('Ingia Kazini', 'Staff Sign In')}</span>
              <ArrowRight className="w-3.5 h-3.5 text-amber-400" />
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="bg-royal-950 text-white py-14 sm:py-20 px-4 sm:px-6">
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 space-y-5">
              <p className="text-xs font-semibold tracking-wider text-amber-300 uppercase">
                AVALON INVESTMENT · Tanzania
              </p>
              <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white [text-wrap:balance] leading-[1.12]">
                Huduma za Wakala wa Fedha na Biashara Mbalimbali chini ya AVALON
              </h1>
              <p className="text-base sm:text-lg text-blue-100/90 leading-relaxed max-w-2xl">
                Tunatoa huduma za kuaminika za kuhamisha na kutoa fedha (M-Pesa, Airtel Money, Yas/Tigo Pesa, HaloPesa, CRDB na NMB Wakala) pamoja na uendeshaji wa maduka ya rejareja, dawa (DLDM), vifaa vya ofisi na huduma nchini Tanzania.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href="#mawasiliano"
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <span>Wasiliana na Mmiliki (Owner)</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
                <a
                  href="#biashara"
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-semibold inline-flex items-center whitespace-nowrap"
                >
                  Tazama Biashara Zetu
                </a>
              </div>
            </div>

            {/* Owner Quick Contact Highlight Card */}
            <div className="lg:col-span-5 bg-white text-slate-900 rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-royal-900 text-amber-400 flex items-center justify-center shrink-0">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-amber-700">
                    Mawasiliano ya Moja kwa Moja
                  </p>
                  <h2 className="font-display font-bold text-lg text-royal-950 truncate">
                    {owner?.name || 'Mmiliki wa AVALON INVESTMENT'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {owner?.title || 'Managing Director & Owner'}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-100 text-sm">
                {owner?.phone ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-600 text-xs">Simu / WhatsApp</span>
                    <a
                      href={`tel:${smsPhone}`}
                      className="font-mono font-bold text-royal-950 hover:underline tabular-nums"
                    >
                      {owner.phone}
                    </a>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">
                    Namba ya simu inaweza kuongezwa kwenye Profile ya Owner.
                  </div>
                )}

                {owner?.email && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-600 text-xs">Barua Pepe</span>
                    <a
                      href={`mailto:${owner.email}`}
                      className="font-medium text-royal-800 hover:underline truncate"
                    >
                      {owner.email}
                    </a>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                {waPhone ? (
                  <a
                    href={`https://wa.me/${waPhone}?text=${encodeURIComponent(
                      'Habari, nimeona taarifa za AVALON INVESTMENT mtandaoni na ningependa kuwasiliana nawe.'
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[42px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>WhatsApp Owner</span>
                  </a>
                ) : (
                  <a
                    href="#mawasiliano"
                    className="min-h-[42px] px-3 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Maelezo Zaidi</span>
                  </a>
                )}

                {owner?.email ? (
                  <a
                    href={`mailto:${owner.email}?subject=${encodeURIComponent(
                      'Mawasiliano · AVALON INVESTMENT'
                    )}`}
                    className="min-h-[42px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-royal-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <Mail className="w-4 h-4 text-royal-800" />
                    <span>Tuma Email</span>
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        {/* Section 01: Money Services */}
        <section id="huduma" className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-6">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-royal-950">
              01. Huduma za Wakala wa Fedha &amp; Benki
            </h2>
            <p className="text-sm sm:text-base text-slate-600 mt-2">
              Weka, toa, na tuma fedha kwa haraka na usalama kupitia mitandao yote mikubwa ya simu na benki za uwakala Tanzania.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {profile.services.map((serviceName) => (
              <div
                key={serviceName}
                className="bg-white border border-slate-200 rounded-2xl p-5 flex items-start gap-3"
              >
                <div className="w-10 h-10 rounded-xl bg-slate-100 text-royal-900 flex items-center justify-center shrink-0">
                  <Landmark className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-base text-royal-950">
                    {serviceName}
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">
                    Huduma za kuweka, kutoa na kutuma fedha · Uhakika wa float kila siku.
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Section 02: Biashara Zetu */}
        <section id="biashara" className="bg-white border-y border-slate-200 py-14 px-4 sm:px-6">
          <div className="max-w-6xl mx-auto space-y-6">
            <div className="max-w-2xl">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-royal-950">
                02. Biashara &amp; Maduka Chini ya AVALON
              </h2>
              <p className="text-sm sm:text-base text-slate-600 mt-2">
                Zaidi ya huduma za kifedha, AVALON INVESTMENT inaendesha maduka na vitengo huru vya biashara vinavyohudumia jamii.
              </p>
            </div>

            {profile.businesses.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-sm text-slate-600">
                Biashara zetu zinajumuisha maduka ya rejareja, duka la dawa muhimu (DLDM), vifaa vya ofisi na shule (stationery), ujenzi (hardware), na huduma za saluni.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {profile.businesses.map((biz) => (
                  <article
                    key={biz.name}
                    className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6 space-y-3"
                  >
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <Store className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>{biz.industry.replace(/_/g, ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {biz.branches.length} {biz.branches.length === 1 ? 'Tawi' : 'Matawi'}
                      </span>
                    </div>
                    <h3 className="font-display font-bold text-lg text-royal-950">
                      {biz.name}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {biz.description}
                    </p>
                    {biz.branches.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/80 space-y-1 text-xs text-slate-600">
                        {biz.branches.map((br) => (
                          <div key={br.name} className="flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-royal-800 shrink-0" />
                            <span>
                              {br.name} · {br.address || br.region}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Section 02B: Tangazo la Huduma ya Halotel Wi-Fi Hotspot */}
        <section id="hotspot" className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-6">
          <div className="rounded-2xl bg-slate-900 text-white p-6 sm:p-8 border border-slate-800 space-y-6">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                  <Wifi className="w-4 h-4" />
                  <span>AVALON HIGH-SPEED WI-FI HOTSPOT · HALOTEL 4G</span>
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                  Pata Intaneti ya Kasi ya Halotel Hotspot Kuanzia TZS 500 Tu!
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Furahia Wi-Fi ya kasi na uhakika ukiwa dukani au karibu na matawi ya AVALON. Unganisha simu au laptop yako muda wowote kwa vifurushi nafuu vyenye muda maalum — ukilipa unapokea Voucher yako papo hapo.
                </p>
              </div>
              {(() => {
                const hsPhone = formatPhoneForWhatsApp(profile.hotspotSupportPhone || owner?.phone || '0613601119');
                return hsPhone ? (
                  <a
                    href={`https://wa.me/${hsPhone}?text=${encodeURIComponent(
                      'Habari AVALON! Nahitaji kifurushi cha Wi-Fi Hotspot (TZS 500 / Masaa 2).'
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[46px] px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap self-start shrink-0"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Omba Voucher Sasa ({profile.hotspotSupportPhone || '0613601119'})</span>
                  </a>
                ) : null;
              })()}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {(profile.hotspotPlans && profile.hotspotPlans.length > 0
                ? profile.hotspotPlans
                : [
                    { name: 'Masaa 2 (Basic)', durationMinutes: 120, priceTzs: 500, speedLimitMbps: 3 },
                    { name: 'Masaa 6 (Half Day)', durationMinutes: 360, priceTzs: 1000, speedLimitMbps: 4 },
                    { name: 'Masaa 24 (Siku Nzima)', durationMinutes: 1440, priceTzs: 2000, speedLimitMbps: 5 },
                    { name: 'Wiki 1 (Unlimited)', durationMinutes: 10080, priceTzs: 10000, speedLimitMbps: 6 },
                  ]
              ).map((plan) => (
                <div
                  key={plan.name}
                  className="rounded-xl bg-slate-800/80 border border-slate-700 p-4 flex flex-col justify-between gap-2"
                >
                  <div>
                    <div className="text-xs font-semibold text-amber-300">{plan.name}</div>
                    <div className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
                      {formatTzs(plan.priceTzs)}
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-700/80 text-xs text-slate-300 flex items-center justify-between font-mono tabular-nums">
                    <span>
                      {plan.durationMinutes >= 1440
                        ? `${Math.round(plan.durationMinutes / 1440)} Siku`
                        : `${Math.round(plan.durationMinutes / 60)} Masaa`}
                    </span>
                    <span>{plan.speedLimitMbps} Mbps</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 03: Matawi ya Wakala */}
        {profile.agencyBranches.length > 0 && (
          <section id="matawi" className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-6">
            <div className="max-w-2xl">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-royal-950">
                03. Matawi Yetu ya Huduma za Wakala
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Tembelea tawi lililo karibu nawe kwa huduma za uhakika za kifedha.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {profile.agencyBranches.map((br) => (
                <div
                  key={br.name}
                  className="bg-white border border-slate-200 rounded-2xl p-5 space-y-1.5"
                >
                  <div className="flex items-center gap-2 font-display font-bold text-base text-royal-950">
                    <Building2 className="w-4 h-4 text-royal-800 shrink-0" />
                    <span>{br.name}</span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {br.address ? `${br.address} · ` : ''}
                    {br.region}, Tanzania
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Section 04: Owner Contact Section */}
        <section
          id="mawasiliano"
          className="max-w-6xl mx-auto px-4 sm:px-6 pb-16 pt-4"
        >
          <div className="bg-royal-950 text-white rounded-2xl p-6 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                04. Wasiliana na Mmiliki (Owner Contact)
              </p>
              <h2 className="font-display text-2xl font-bold text-white">
                {owner?.name || 'Mmiliki wa AVALON INVESTMENT'}
              </h2>
              <p className="text-sm text-blue-100/85">
                {owner?.title || 'Managing Director & Owner'} · Kwa ushirikiano wa kibiashara, maulizo ya huduma, au uwekezaji, wasiliana moja kwa moja kupitia Simu, WhatsApp, au Barua Pepe.
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-4 text-xs text-blue-100 font-mono">
                {owner?.phone && <span>Simu: {owner.phone}</span>}
                {owner?.email && <span>Email: {owner.email}</span>}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {owner?.phone && (
                <a
                  href={`tel:${smsPhone}`}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Phone className="w-4 h-4" />
                  <span>Piga Simu</span>
                </a>
              )}
              {waPhone && (
                <a
                  href={`https://wa.me/${waPhone}?text=${encodeURIComponent(
                    'Habari, ninahitaji kuwasiliana na uongozi wa AVALON INVESTMENT.'
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Tuma WhatsApp</span>
                </a>
              )}
              {owner?.email && (
                <a
                  href={`mailto:${owner.email}?subject=${encodeURIComponent(
                    'Mawasiliano · AVALON INVESTMENT'
                  )}`}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Mail className="w-4 h-4" />
                  <span>Email</span>
                </a>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-white border-t border-slate-200 py-6 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>
            &copy; {new Date().getFullYear()} {profile.companyName} · Tanzania
          </span>
          <button
            type="button"
            onClick={onGoToSignIn}
            className="font-semibold text-royal-900 hover:underline cursor-pointer"
          >
            Staff &amp; Owner Workspace Login →
          </button>
        </div>
      </footer>
    </div>
  );
};
