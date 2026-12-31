import React, { useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Cloud,
  Eye,
  Fingerprint,
  Globe,
  LockKeyhole,
  Mail,
  Phone,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { BUSINESS_DEMO_USERS } from '../data/businessDemoData.ts';
import { DEMO_USERS } from '../data/demoData';
import { LanguageToggle, useLanguage } from '../i18n';
import { signInWithFingerprintPasskey } from '../utils/webauthnClient';
import type { UserAccount } from '../types';
import { BrandMark } from './BrandMark';
import {
  type PublicCompanyProfile,
  PublicCompanyShowcase,
} from './PublicCompanyShowcase';
import { PublicCommunityFeed } from './PublicCommunityFeed';
import { PWAInstallButton } from './PWAControls';
import { AvalonAnthemControl } from './AvalonAnthemControl';
import {
  type CompanyRecoveryPack,
  getOrCreateClientDeviceId,
  loadCachedRuntimeMode,
  loadCompanyRecoveryPack,
  saveCachedRuntimeMode,
} from '../utils/storage';

interface LoginScreenProps {
  onLoginSuccess: (payload: { token: string | null; user: UserAccount }) => void;
  onBackToWebsite?: () => void;
  onOpenSpinLottery?: () => void;
  isOffline?: boolean;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLoginSuccess,
  onBackToWebsite,
  onOpenSpinLottery,
  isOffline = false,
}) => {
  const { t } = useLanguage();
  const initialCachedMode = loadCachedRuntimeMode();
  const initialDemoAllowed = initialCachedMode?.demoModeAllowed === true;

  const [demoModeAllowed, setDemoModeAllowed] = useState(initialDemoAllowed);
  const [bootstrapRequired, setBootstrapRequired] = useState(
    !isOffline && Boolean(initialCachedMode?.bootstrapRequired)
  );
  const [authMode, setAuthMode] = useState<'LOGIN' | 'BOOTSTRAP'>('LOGIN');

  // Login fields
  const [email, setEmail] = useState(initialDemoAllowed ? DEMO_USERS[0].email : '');
  const [accessCode, setAccessCode] = useState(
    initialDemoAllowed ? DEMO_USERS[0].demoAccessCode || '' : ''
  );
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);

  // Bootstrap Owner fields (Stage 3F-1C)
  const [bootToken, setBootToken] = useState('');
  const [bootName, setBootName] = useState('');
  const [bootEmail, setBootEmail] = useState('');
  const [bootUsername, setBootUsername] = useState('');
  const [bootPhone, setBootPhone] = useState('');
  const [bootTitle, setBootTitle] = useState('Managing Director & Owner');
  const [bootAccessCode, setBootAccessCode] = useState('');

  const [demoTab, setDemoTab] = useState<'MONEY' | 'BUSINESS'>('MONEY');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [recoveryPack] = useState<CompanyRecoveryPack | null>(() =>
    loadCompanyRecoveryPack()
  );
  const [restoreSuccessMsg, setRestoreSuccessMsg] = useState<string | null>(null);
  const [hasProductionOwner, setHasProductionOwner] = useState<boolean>(true);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);
  const [isGoogleAuthBusy, setIsGoogleAuthBusy] = useState(false);
  const [isBiometricBusy, setIsBiometricBusy] = useState(false);

  const [viewMode, setViewMode] = useState<'PORTAL' | 'COMPANY'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('view') === 'company' || window.location.hash === '#company') {
        return 'COMPANY';
      }
    }
    return 'PORTAL';
  });

  const [publicProfile, setPublicProfile] = useState<PublicCompanyProfile>({
    companyName: 'AVALON INVESTMENT',
    tagline:
      'Huduma za Wakala wa Fedha (M-Pesa, Airtel Money, Yas/Tigo Pesa, HaloPesa, CRDB & NMB) na Biashara Tanzania',
    services: [
      'M-Pesa (Vodacom)',
      'Airtel Money',
      'Yas / Tigo Pesa',
      'HaloPesa',
      'CRDB Wakala',
      'NMB Wakala',
    ],
    agencyBranches: [],
    businesses: [],
    hotspotPlans: [
      {
        name: 'Masaa 2 (Basic)',
        durationMinutes: 120,
        priceTzs: 500,
        speedLimitMbps: 3,
      },
      {
        name: 'Masaa 6 (Standard)',
        durationMinutes: 360,
        priceTzs: 1000,
        speedLimitMbps: 4,
      },
      {
        name: 'Masaa 24 (Full Day)',
        durationMinutes: 1440,
        priceTzs: 2000,
        speedLimitMbps: 5,
      },
    ],
    hotspotSupportPhone: '0613601119',
    ownerContact: recoveryPack?.owner
      ? {
          name: recoveryPack.owner.name,
          title: recoveryPack.owner.title || 'Managing Director & Owner',
          email: recoveryPack.owner.email,
          phone: recoveryPack.owner.phone || null,
        }
      : null,
  });

  useEffect(() => {
    if (recoveryPack?.owner) {
      setBootName((prev) => prev || recoveryPack.owner.name);
      setBootEmail((prev) => prev || recoveryPack.owner.email);
      setBootUsername((prev) => prev || recoveryPack.owner.username || '');
      setBootPhone((prev) => prev || recoveryPack.owner.phone || '');
      setBootTitle((prev) => prev || recoveryPack.owner.title || 'Managing Director & Owner');
    }
  }, [recoveryPack]);

  useEffect(() => {
    if (isOffline) return;
    let disposed = false;
    let unsub: (() => void) | null = null;
    const idleTimer = window.setTimeout(() => {
      void import('../firebase')
        .then(({ watchFirebaseAuthState }) => {
          if (disposed) return;
          unsub = watchFirebaseAuthState((fbUser) => {
            if (!disposed) setFirebaseUser(fbUser);
          });
        })
        .catch(() => {
          // Ignore optional Firebase preload errors
        });
    }, 900);
    return () => {
      disposed = true;
      window.clearTimeout(idleTimer);
      unsub?.();
    };
  }, [isOffline]);

  useEffect(() => {
    if (isOffline) {
      setBootstrapRequired(false);
      setAuthMode('LOGIN');
      return;
    }
    let active = true;
    fetch('/api/auth/runtime-mode', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            demoModeAllowed?: boolean;
            bootstrapRequired?: boolean;
            hasProductionOwner?: boolean;
          } | null
        ) => {
          if (!active || !data) return;
          saveCachedRuntimeMode(data);
          setHasProductionOwner(Boolean(data.hasProductionOwner));
          if (data.demoModeAllowed === false) {
            setDemoModeAllowed(false);
            setEmail('');
            setAccessCode('');
          } else if (data.demoModeAllowed === true) {
            setDemoModeAllowed(true);
            if (data.hasProductionOwner) {
              setEmail((prev) => (prev === DEMO_USERS[0].email ? '' : prev));
              setAccessCode((prev) =>
                prev === (DEMO_USERS[0].demoAccessCode || '') ? '' : prev
              );
            } else {
              setEmail((prev) => prev || DEMO_USERS[0].email);
              setAccessCode((prev) => prev || DEMO_USERS[0].demoAccessCode || '');
            }
          }
          if (data.bootstrapRequired) {
            setBootstrapRequired(true);
            setAuthMode('BOOTSTRAP');
          } else if (data.bootstrapRequired === false) {
            setBootstrapRequired(false);
            setAuthMode('LOGIN');
          }
        }
      )
      .catch(() => {
        // Keep cached safe production defaults
      });
    return () => {
      active = false;
    };
  }, [isOffline]);

  // Auto-restore company accounts & data silently in background if server restarted and Firebase Google session is active
  useEffect(() => {
    if (isOffline || !firebaseUser || hasProductionOwner) return;
    let active = true;
    const autoRestoreFromCloud = async () => {
      try {
        const { loadCloudVaultFromFirestore } = await import('../services/cloudVault');
        const { snapshot } = await loadCloudVaultFromFirestore(firebaseUser);
        if (!active || !snapshot || snapshot.users.length === 0) return;
        const idToken = await firebaseUser.getIdToken();
        const res = await fetch('/api/auth/cloud-restore', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Avalon-Client': 'avalon-web',
            'X-Avalon-Device-Id': getOrCreateClientDeviceId(),
          },
          body: JSON.stringify({
            idToken,
            autoLogin: false,
            snapshot: {
              users: snapshot.users,
              moneyState: snapshot.moneyState,
              businessState: snapshot.businessState,
            },
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          restoredFromCloud?: boolean;
        };
        if (!active || !res.ok || !data.ok) return;
        setHasProductionOwner(true);
        const ownerMatch = snapshot.users.find((u) => u.profile.role === 'OWNER');
        if (ownerMatch && !email) {
          setEmail(ownerMatch.profile.email);
        }
        setCloudNotice(
          `Akaunti zako za Cloud (${snapshot.users.length} watumiaji, ${snapshot.moneyState.branches.length} matawi ya wakala, ${snapshot.businessState.businesses.length} biashara) zimepakiwa tayari kwenye server.`
        );
      } catch {
        // Silent background attempt; user can click Google button manually
      }
    };
    void autoRestoreFromCloud();
    return () => {
      active = false;
    };
  }, [isOffline, firebaseUser, hasProductionOwner, email]);

  useEffect(() => {
    // Sync canonical & og:url dynamically
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const currentUrl = `${window.location.origin}${window.location.pathname}`;
      let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
      if (!canonical) {
        canonical = document.createElement('link');
        canonical.rel = 'canonical';
        document.head.appendChild(canonical);
      }
      canonical.href = currentUrl;

      let ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
      if (!ogUrl) {
        ogUrl = document.createElement('meta');
        ogUrl.setAttribute('property', 'og:url');
        document.head.appendChild(ogUrl);
      }
      ogUrl.content = currentUrl;
    }

    if (isOffline) return;
    let active = true;
    fetch('/api/public/company-profile')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublicCompanyProfile | null) => {
        if (!active || !data) return;
        setPublicProfile(data);

        // Update JSON-LD structured data dynamically with live businesses & owner contact
        const scriptEl = document.getElementById('avalon-jsonld');
        if (scriptEl) {
          const currentUrl = `${window.location.origin}${window.location.pathname}`;
          const orgSchema: Record<string, unknown> = {
            '@type': 'Organization',
            name: data.companyName,
            alternateName: 'AVALON',
            url: currentUrl,
            description: data.tagline,
            areaServed: { '@type': 'Country', name: 'Tanzania' },
            ...(data.ownerContact
              ? {
                  founder: {
                    '@type': 'Person',
                    name: data.ownerContact.name,
                    jobTitle: data.ownerContact.title,
                  },
                  contactPoint: {
                    '@type': 'ContactPoint',
                    contactType: 'customer service',
                    ...(data.ownerContact.phone ? { telephone: data.ownerContact.phone } : {}),
                    email: data.ownerContact.email,
                    areaServed: 'TZ',
                    availableLanguage: ['sw', 'en'],
                  },
                }
              : {}),
            ...(data.businesses.length > 0
              ? {
                  subOrganization: data.businesses.map((b) => ({
                    '@type': 'LocalBusiness',
                    name: b.name,
                    description: b.description,
                  })),
                }
              : {}),
          };

          scriptEl.textContent = JSON.stringify({
            '@context': 'https://schema.org',
            '@graph': [
              orgSchema,
              {
                '@type': 'WebApplication',
                name: 'AVALON BUSINESS MANAGEMENT SYSTEM',
                url: currentUrl,
                applicationCategory: 'BusinessApplication',
                operatingSystem: 'All',
                description: data.tagline,
              },
            ],
          });
        }
      })
      .catch(() => {
        // Keep default public profile
      });
    return () => {
      active = false;
    };
  }, [isOffline]);

  const performLogin = async (
    loginEmail: string,
    loginCode: string,
    loginMfaCode?: string
  ) => {
    setError(null);
    setIsSubmitting(true);
    try {
      const deviceId = getOrCreateClientDeviceId();
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Avalon-Client': 'avalon-web',
          'X-Avalon-Device-Id': deviceId,
        },
        body: JSON.stringify({
          email: loginEmail.trim(),
          accessCode: loginCode.trim(),
          ...(loginMfaCode ? { mfaCode: loginMfaCode.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: UserAccount;
        mfaRequired?: boolean;
        error?: string;
      };
      if (data.mfaRequired) {
        setMfaRequired(true);
      }
      if (!res.ok || !data.user) {
        const baseMsg = data.error || 'Could not authenticate employee.';
        if (res.status === 401 && !isOffline && !data.mfaRequired) {
          setError(
            `${baseMsg} ${t(
              'Kama umeingia kwenye link mpya/App iliyosakinishwa au ulitumia Google mara ya kwanza, bonyeza "Ingia na Google" hapo chini ili kuingia moja kwa moja na kusawazisha namba ya siri.',
              'If you opened a new/installed app link or originally signed in with Google, click "Sign In with Google" below to sign in and sync your password.'
            )}`
          );
        } else {
          setError(baseMsg);
        }
        return;
      }
      onLoginSuccess({ token: data.token ?? null, user: data.user });
    } catch {
      setError(
        'Unable to reach the AVALON server. Check your connection and try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const deviceId = getOrCreateClientDeviceId();
      const res = await fetch('/api/auth/bootstrap-owner', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Avalon-Client': 'avalon-web',
          'X-Avalon-Device-Id': deviceId,
        },
        body: JSON.stringify({
          bootstrapToken: bootToken,
          name: bootName,
          email: bootEmail,
          username: bootUsername || undefined,
          phone: bootPhone || undefined,
          title: bootTitle || undefined,
          accessCode: bootAccessCode,
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: UserAccount;
        error?: string;
      };
      if (!res.ok || !data.user) {
        setError(data.error || 'Owner bootstrap setup failed.');
        return;
      }
      setBootToken('');
      setBootAccessCode('');
      saveCachedRuntimeMode({
        demoModeAllowed,
        bootstrapRequired: false,
      });
      onLoginSuccess({ token: data.token ?? null, user: data.user });
    } catch {
      setError('Unable to reach AVALON server during Owner bootstrap.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRestoreFromPack = async () => {
    if (!bootToken.trim()) {
      setError('Tafadhali weka Bootstrap Token kwanza ili kuthibitisha haki ya Owner.');
      return;
    }
    if (!recoveryPack) {
      setError('Hakuna taarifa za kurejesha zilizopatikana kwenye kifaa hiki.');
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      const deviceId = getOrCreateClientDeviceId();
      const res = await fetch('/api/auth/bootstrap-restore-company', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Avalon-Client': 'avalon-web',
          'X-Avalon-Device-Id': deviceId,
        },
        body: JSON.stringify({
          bootstrapToken: bootToken.trim(),
          owner: recoveryPack.owner,
          staffAccounts: recoveryPack.staffAccounts,
          branches: recoveryPack.branches,
          businesses: recoveryPack.businesses,
          products: recoveryPack.products,
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: UserAccount;
        error?: string;
        message?: string;
        restored?: { staffCount: number; branchCount: number };
      };
      if (!res.ok || !data.user) {
        setError(data.error || 'Urejeshaji wa taarifa za kampuni umeshindikana.');
        return;
      }
      setRestoreSuccessMsg(
        `Data zote zimerejeshwa kikamilifu! Matawi ${data.restored?.branchCount ?? recoveryPack.branches.length} na wafanyakazi ${data.restored?.staffCount ?? recoveryPack.staffAccounts.length} wapo tayari.`
      );
      saveCachedRuntimeMode({
        demoModeAllowed,
        bootstrapRequired: false,
      });
      setTimeout(() => {
        onLoginSuccess({ token: data.token ?? null, user: data.user! });
      }, 1000);
    } catch {
      setError('Imeshindikana kuwasiliana na server wakati wa kurejesha data.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void performLogin(email, accessCode, mfaRequired ? mfaCode : undefined);
  };

  const handleQuickSelect = (user: UserAccount) => {
    if (!demoModeAllowed) return;
    const code = user.demoAccessCode || '';
    setEmail(user.email);
    setAccessCode(code);
    setMfaCode('');
    setMfaRequired(false);
    void performLogin(user.email, code);
  };

  const handleFingerprintSignIn = async () => {
    if (isOffline) {
      setError(
        t(
          'Unahitaji intaneti mara ya kwanza kuthibitisha Fingerprint kwenye server.',
          'Internet connection is required to verify biometric sign-in.'
        )
      );
      return;
    }
    setError(null);
    setCloudNotice(null);
    setIsBiometricBusy(true);
    try {
      const result = await signInWithFingerprintPasskey(email);
      onLoginSuccess({ token: result.token, user: result.user });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t(
              'Imeshindikana kuingia kwa Fingerprint.',
              'Fingerprint sign-in failed.'
            )
      );
    } finally {
      setIsBiometricBusy(false);
    }
  };

  const handleGoogleCloudSignIn = async () => {
    if (isOffline) {
      setError('Unahitaji intaneti kuingia au kurejesha akaunti kupitia Google Cloud.');
      return;
    }
    setError(null);
    setCloudNotice(null);
    setIsGoogleAuthBusy(true);
    try {
      const { signInWithGoogle } = await import('../firebase');
      const fbUser = firebaseUser ?? (await signInWithGoogle());
      setFirebaseUser(fbUser);
      const idToken = await fbUser.getIdToken();
      const postCloudRestore = async (payload: Record<string, unknown>) => {
        const res = await fetch('/api/auth/cloud-restore', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Avalon-Client': 'avalon-web',
            'X-Avalon-Device-Id': getOrCreateClientDeviceId(),
          },
          body: JSON.stringify(payload),
        });
        const body = (await res.json().catch(() => ({}))) as {
          token?: string;
          user?: UserAccount;
          error?: string;
          needsSnapshot?: boolean;
        };
        return { res, body };
      };

      // Fast path: check if server already holds the live Owner & database before downloading full Firestore vault
      let { res, body: data } = await postCloudRestore({
        idToken,
        autoLogin: true,
        checkVaultFirst: true,
        snapshot: null,
      });

      if (res.ok && data.needsSnapshot) {
        const { loadCloudVaultFromFirestore } = await import('../services/cloudVault');
        const { snapshot } = await loadCloudVaultFromFirestore(fbUser).catch(() => ({
          snapshot: null,
        }));
        ({ res, body: data } = await postCloudRestore({
          idToken,
          autoLogin: true,
          snapshot: snapshot
            ? {
                users: snapshot.users,
                moneyState: snapshot.moneyState,
                businessState: snapshot.businessState,
              }
            : null,
        }));
      }

      if (!res.ok || !data.user) {
        setError(
          data.error ||
            t(
              'Imeshindikana kuingia kupitia Google Cloud.',
              'Could not sign in via Google Cloud.'
            )
        );
        return;
      }
      onLoginSuccess({ token: data.token ?? null, user: data.user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In imeshindwa.';
      if (msg.includes('unauthorized-domain')) {
        const host =
          typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setError(
          t(
            `Domain (${host}) bado haijaruhusiwa kwenye Firebase Authentication. Nenda Firebase Console -> Authentication -> Settings -> Authorized domains, kisha uongeze "${host}".`,
            `Domain (${host}) is not yet authorized in Firebase Authentication. Go to Firebase Console -> Authentication -> Settings -> Authorized domains and add "${host}".`
          )
        );
      } else if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setIsGoogleAuthBusy(false);
    }
  };

  const visibleDemoUsers = demoTab === 'MONEY' ? DEMO_USERS : BUSINESS_DEMO_USERS;

  if (viewMode === 'COMPANY') {
    return (
      <PublicCompanyShowcase
        profile={publicProfile}
        onGoToSignIn={() => setViewMode('PORTAL')}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:grid lg:grid-cols-12">
      {/* Royal Blue & Gold Executive Brand Panel */}
      <aside className="lg:col-span-5 bg-gradient-to-b from-[#051330] via-[#071942] to-[#040e24] border-r border-amber-400/20 text-white px-6 py-8 sm:px-10 lg:px-12 lg:py-12 flex flex-col justify-between shadow-2xl relative overflow-hidden">
        {/* Subtle Gold Shimmer Top Line */}
        <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-amber-400 to-transparent opacity-80" />

        <div className="relative z-10">
          {/* Festive Christmas / X-mas Greeting Banner */}
          <div className="mb-4 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-emerald-600 p-3 text-white text-xs font-bold shadow-lg flex items-center justify-between gap-2 animate-pulse">
            <div className="flex items-center gap-2">
              <span className="text-lg">🎄</span>
              <span>Heri ya Sikukuu ya Krismasi na Mwaka Mpya kutoka AVALON! 🎅🎁</span>
            </div>
            <span className="bg-white/20 px-2 py-0.5 rounded text-[10px] uppercase font-mono">X-Mas Special</span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <BrandMark
              variant="light"
              title="AVALON SYSTEM"
              subtitle={t('Wakala wa Fedha & Biashara POS', 'Money Services & Multi-Business POS')}
            />
            <div className="flex items-center gap-2 shrink-0">
              <LanguageToggle variant="dark" compact />
              <PWAInstallButton compact />
            </div>
          </div>

          <div className="mt-8 lg:mt-14 max-w-md">
            <p className="text-xs font-medium tracking-wider text-amber-300 uppercase">
              AVALON INVESTMENT · Tanzania Platform (TZS)
            </p>
            <h1 className="mt-3 font-display text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-white [text-wrap:balance]">
              Agency Money Services &amp; Multi-Business POS in One System
            </h1>
            <p className="mt-4 text-sm sm:text-base text-blue-100/85 leading-relaxed">
              Manage M-Pesa, Airtel Money, Yas/Tigo Pesa, HaloPesa, CRDB &amp; NMB
              agency floats alongside independent retail, pharmacy (DLDM),
              stationery, hardware, and salon POS operations.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setViewMode('COMPANY')}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Globe className="w-4 h-4" />
                <span>Kuhusu AVALON &amp; Mawasiliano</span>
              </button>
              {onOpenSpinLottery && (
                <button
                  type="button"
                  onClick={onOpenSpinLottery}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>Cheza Spin (Bahati Nasibu)</span>
                </button>
              )}
            </div>

            {/* Pre-Login Wi-Fi Hotspot Service Advertisement */}
            <div className="mt-5 rounded-xl bg-white/8 border border-amber-400/35 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-amber-300 text-xs font-bold uppercase tracking-wide">
                  <Wifi className="w-4 h-4" />
                  <span>AVALON WI-FI HOTSPOT · HIGH-SPEED INTERNET</span>
                </div>
                <span className="font-mono text-xs font-bold text-emerald-300 tabular-nums">
                  {publicProfile.hotspotPlans && publicProfile.hotspotPlans.length > 0
                    ? `Kuanzia TZS ${Math.min(...publicProfile.hotspotPlans.map((p) => p.priceTzs)).toLocaleString()}`
                    : 'Kuanzia TZS 500'}
                </span>
              </div>
              <p className="text-xs text-blue-100/90 leading-relaxed">
                Pata intaneti ya kasi ya AVALON Wi-Fi Hotspot papo hapo kwa vifurushi nafuu vya muda na voucher za moja kwa moja.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                <span className="text-blue-200">
                  Msaada / Nunua Voucher:{' '}
                  <strong className="font-mono text-white">
                    {publicProfile.hotspotSupportPhone || '0613601119'}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => setViewMode('COMPANY')}
                  className="text-amber-300 hover:text-amber-200 font-semibold underline cursor-pointer"
                >
                  Tazama Vifurushi Vyote →
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-8 pt-6 border-t border-white/10 space-y-3 text-xs text-blue-100/80">
          {publicProfile.ownerContact && (
            <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-1">
              <div className="font-semibold text-amber-300">
                Mawasiliano ya Mmiliki · {publicProfile.ownerContact.name}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-blue-100">
                {publicProfile.ownerContact.phone && (
                  <a
                    href={`tel:${publicProfile.ownerContact.phone}`}
                    className="inline-flex items-center gap-1 hover:underline"
                  >
                    <Phone className="w-3 h-3 text-amber-400" />
                    <span>{publicProfile.ownerContact.phone}</span>
                  </a>
                )}
                <a
                  href={`mailto:${publicProfile.ownerContact.email}`}
                  className="inline-flex items-center gap-1 hover:underline"
                >
                  <Mail className="w-3 h-3 text-amber-400" />
                  <span>{publicProfile.ownerContact.email}</span>
                </a>
              </div>
            </div>
          )}
          {onBackToWebsite ? (
            <button
              type="button"
              onClick={onBackToWebsite}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-300 hover:text-amber-200 hover:underline cursor-pointer"
            >
              <span>&larr; {t('Rudi kwenye Tovuti ya AVALON', 'Back to AVALON Website')}</span>
            </button>
          ) : (
            <a
              href="/welcome"
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-300 hover:text-amber-200 hover:underline"
            >
              <span>Tovuti ya AVALON &amp; Maelekezo ya Kuweka App &rarr;</span>
            </a>
          )}
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Strict financial separation between Money Services floats and Business
              POS cash drawers, with individual employee accounts and RBAC.
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <WifiOff className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Offline-first device queues for both Agency Transactions and POS
              Checkout with automatic SQLite sync and duplicate prevention.
            </span>
          </div>
          <div className="pt-2 text-[11px] text-amber-300/90 font-medium">
            {demoModeAllowed
              ? 'DEMO ENVIRONMENT · Sample figures stored in local SQLite via Express API · No live telco, bank, or cloud payment APIs connected.'
              : 'PRODUCTION READY · HttpOnly Cookie Sessions · Strict CSRF & Device Controls Active.'}
          </div>
        </div>
      </aside>

      {/* Login Form + Owner Bootstrap + Demo Role Switcher */}
      <main className="lg:col-span-7 px-4 py-8 sm:px-8 lg:px-14 lg:py-12 flex items-center justify-center">
        <div className="w-full max-w-xl space-y-7">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-5 border-b border-slate-100">
              <div>
                <h2 className="font-display text-xl font-bold text-royal-950">
                  {authMode === 'BOOTSTRAP'
                    ? t('Usanidi wa Kwanza wa Mmiliki (Owner)', 'First-Time Owner Setup')
                    : t('Ingia Kazini (Wafanyakazi & Mmiliki)', 'Staff & Owner Sign In')}
                </h2>
                <p className="text-sm text-slate-500 mt-0.5">
                  {authMode === 'BOOTSTRAP'
                    ? t(
                        'Unda akaunti ya kwanza ya Mmiliki kwa kutumia token ya usalama',
                        'Provision the initial Owner account using your one-time bootstrap token'
                      )
                    : demoModeAllowed
                    ? t(
                        'Mazingira ya Demo · Kikao kilichothibitishwa kwa kila kifaa',
                        'Demo Environment · Server-verified session per employee device'
                      )
                    : t(
                        'Mazingira Halisi (Production) · Kikao kilichothibitishwa kwa kila kifaa',
                        'Production Environment · Server-verified session per employee device'
                      )}
                </p>
              </div>
              {bootstrapRequired && (
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('LOGIN');
                      setError(null);
                    }}
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      authMode === 'LOGIN' ? 'bg-royal-900 text-white' : 'text-slate-600'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('BOOTSTRAP');
                      setError(null);
                    }}
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      authMode === 'BOOTSTRAP' ? 'bg-amber-400 text-royal-950' : 'text-slate-600'
                    }`}
                  >
                    Owner Setup
                  </button>
                </div>
              )}
              {!bootstrapRequired && demoModeAllowed && (
                <span className="text-xs font-mono font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md">
                  DEMO DATA
                </span>
              )}
            </div>

            {isOffline && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">Device Offline:</span> Connect to the internet once to sign in on this device. Once signed in, AVALON opens and saves transactions offline automatically.
                </div>
              </div>
            )}

            {authMode === 'BOOTSTRAP' && bootstrapRequired ? (
              <div className="mt-6 space-y-6">
                {recoveryPack && (
                  <div className="bg-gradient-to-br from-amber-50 to-blue-50 border-2 border-amber-300 rounded-2xl p-4 sm:p-5 space-y-3.5">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-amber-400 text-royal-950 flex items-center justify-center shrink-0 shadow-xs">
                        <Sparkles className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-display font-bold text-royal-950 text-sm sm:text-base">
                          ⚡ Rejesha Data Zilizotunzwa Kwenye Kifaa Hiki
                        </h3>
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                          Kifaa hiki kilitunza data zako za Owner <strong>{recoveryPack.owner.name}</strong> ({recoveryPack.owner.email}), matawi <strong>{recoveryPack.branches.length}</strong>, na wafanyakazi <strong>{recoveryPack.staffAccounts.length}</strong>. Weka tu Bootstrap Token hapo chini kurejesha kila kitu kwenye server kwa mbofyo mmoja!
                        </p>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-royal-950 mb-1">
                        One-Time Bootstrap Token
                      </label>
                      <input
                        type="password"
                        value={bootToken}
                        onChange={(e) => setBootToken(e.target.value)}
                        placeholder="Weka AVALON_BOOTSTRAP_TOKEN"
                        className="w-full h-10 px-3.5 rounded-xl border border-amber-300 bg-white font-mono text-sm focus:outline-hidden focus:ring-2 focus:ring-amber-400"
                      />
                    </div>

                    {restoreSuccessMsg ? (
                      <div className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>{restoreSuccessMsg}</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isSubmitting || !bootToken.trim()}
                        onClick={() => void handleRestoreFromPack()}
                        className="w-full min-h-[44px] bg-royal-950 hover:bg-royal-900 disabled:opacity-50 text-amber-400 font-bold text-xs sm:text-sm rounded-xl px-4 py-2.5 flex items-center justify-center gap-2 cursor-pointer shadow-md transition-all"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>
                          {isSubmitting
                            ? 'Inarejesha Data Kwenye Server...'
                            : '⚡ Rejesha Akaunti & Matawi Yote Kwenye Server'}
                        </span>
                      </button>
                    )}

                    <div className="text-[11px] text-center text-slate-500 pt-1">
                      Au jaza fomu hapa chini kama unataka kuanza upya bila kurejesha data za awali.
                    </div>
                  </div>
                )}

                <form onSubmit={handleBootstrapSubmit} className="space-y-3.5 text-sm">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      One-Time Bootstrap Token
                    </label>
                    <input
                      type="password"
                      required
                      value={bootToken}
                      onChange={(e) => setBootToken(e.target.value)}
                      placeholder="Enter AVALON_BOOTSTRAP_TOKEN"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Owner Full Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={bootName}
                        onChange={(e) => setBootName(e.target.value)}
                        placeholder="Enter Owner full name"
                        className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Owner Email *
                      </label>
                      <input
                        type="email"
                        required
                        value={bootEmail}
                        onChange={(e) => setBootEmail(e.target.value)}
                        placeholder="owner@yourcompany.com"
                        className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Username (optional)
                      </label>
                      <input
                        type="text"
                        value={bootUsername}
                        onChange={(e) => setBootUsername(e.target.value)}
                        placeholder="owner.hq"
                        className="w-full h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Phone (optional)
                      </label>
                      <input
                        type="text"
                        value={bootPhone}
                        onChange={(e) => setBootPhone(e.target.value)}
                        placeholder="+255 7XX XXX XXX"
                        className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Job Title
                    </label>
                    <input
                      type="text"
                      value={bootTitle}
                      onChange={(e) => setBootTitle(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Owner Access Code (min 8 characters) *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={bootAccessCode}
                      onChange={(e) => setBootAccessCode(e.target.value)}
                      placeholder="Choose strong Owner password"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm"
                    />
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5"
                    >
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full min-h-[48px] bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-royal-950 font-bold text-sm rounded-xl px-5 py-3 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <span>
                      {isSubmitting
                        ? 'Provisioning Owner...'
                        : 'Create Owner Account & Sign In'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="login-email"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    Employee Email or Username
                  </label>
                  <input
                    id="login-email"
                    type="text"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-royal-700 focus:border-royal-700"
                    placeholder="staff@yourcompany.com or username"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-code"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    {demoModeAllowed ? 'Demo Access Code' : 'Staff Access Code'}
                  </label>
                  <div className="relative">
                    <LockKeyhole className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-code"
                      type={demoModeAllowed ? 'text' : 'password'}
                      value={accessCode}
                      onChange={(e) => setAccessCode(e.target.value)}
                      required
                      className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-royal-700 focus:border-royal-700"
                      placeholder={demoModeAllowed ? 'AVALON-OWN' : 'Enter access code'}
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500">
                    Never enter your personal M-Pesa, Airtel, NMB, or CRDB PIN.
                  </p>
                </div>

                {mfaRequired && (
                  <div>
                    <label
                      htmlFor="login-mfa"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Authenticator / Recovery Code
                    </label>
                    <input
                      id="login-mfa"
                      type="text"
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      required
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-royal-700 focus:border-royal-700"
                      placeholder="6-digit TOTP or recovery code"
                    />
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting || isGoogleAuthBusy || isBiometricBusy}
                  className="w-full min-h-[48px] bg-gradient-to-r from-royal-950 via-royal-900 to-royal-950 hover:from-royal-900 hover:to-royal-800 border border-amber-400/40 text-amber-300 font-extrabold text-sm rounded-xl px-5 py-3 flex items-center justify-center gap-2 shadow-md shadow-royal-950/20 transition-all cursor-pointer disabled:opacity-60 active:scale-98"
                >
                  <span>
                    {isSubmitting
                      ? 'Verifying Credentials...'
                      : 'Sign In to Workspace'}
                  </span>
                  <ArrowRight className="w-4 h-4 text-amber-400" />
                </button>

                {/* Biometric Fingerprint / Face ID Sign-In */}
                {!isOffline && (
                  <button
                    type="button"
                    disabled={isSubmitting || isGoogleAuthBusy || isBiometricBusy}
                    onClick={() => void handleFingerprintSignIn()}
                    className="w-full min-h-[46px] bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 hover:from-amber-300 hover:to-amber-200 text-royal-950 font-extrabold text-sm rounded-xl px-4 py-2.5 flex items-center justify-center gap-2.5 shadow-sm transition-all cursor-pointer disabled:opacity-60 active:scale-98"
                  >
                    <Fingerprint className={`w-5 h-5 shrink-0 ${isBiometricBusy ? 'animate-pulse' : ''}`} />
                    <span>
                      {isBiometricBusy
                        ? t('Weka Kidole Kwenye Kihisi...', 'Touch Fingerprint Sensor...')
                        : t('Ingia kwa Fingerprint / Face ID', 'Sign In with Fingerprint / Face ID')}
                    </span>
                  </button>
                )}

                {/* Firebase Google Cloud Owner Persistence & 1-Click Restore */}
                {!isOffline && (
                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    {cloudNotice && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{cloudNotice}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={isSubmitting || isGoogleAuthBusy || isBiometricBusy}
                      onClick={() => void handleGoogleCloudSignIn()}
                      className="w-full min-h-[46px] bg-white hover:bg-slate-50 border border-slate-300 text-royal-950 font-semibold text-sm rounded-xl px-4 py-2.5 flex items-center justify-center gap-2.5 transition-colors cursor-pointer shadow-xs"
                    >
                      {isGoogleAuthBusy ? (
                        <RefreshCw className="w-4 h-4 animate-spin text-royal-800" />
                      ) : (
                        <Cloud className="w-4 h-4 text-royal-800" />
                      )}
                      <span>
                        {firebaseUser
                          ? t(
                              `Ingia / Rejesha Cloud kama ${firebaseUser.email}`,
                              `Sign In / Restore Cloud as ${firebaseUser.email}`
                            )
                          : t(
                              'Ingia na Google (Mmiliki au Mfanyakazi)',
                              'Sign In with Google (Owner or Staff)'
                            )}
                      </span>
                    </button>
                    {firebaseUser && (
                      <div className="flex items-center justify-between text-[11px] text-slate-500 px-1">
                        <span>Google Cloud imeunganishwa: {firebaseUser.email}</span>
                        <button
                          type="button"
                          onClick={() => {
                            void import('../firebase').then(({ signOutFirebase }) => signOutFirebase());
                            setFirebaseUser(null);
                            setCloudNotice(null);
                          }}
                          className="text-slate-600 hover:text-red-700 underline cursor-pointer"
                        >
                          Badili Google
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </form>
            )}
          </div>

          {/* Instant Demo Role Cards (Hidden in production mode or during Owner bootstrap) */}
          {demoModeAllowed && !bootstrapRequired && !isOffline && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-sm font-semibold text-slate-800">
                  Quick Sign In as Demo Staff
                </h3>
                <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
                  <button
                    type="button"
                    onClick={() => setDemoTab('MONEY')}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                      demoTab === 'MONEY'
                        ? 'bg-royal-900 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    Executive &amp; Money ({DEMO_USERS.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDemoTab('BUSINESS')}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                      demoTab === 'BUSINESS'
                        ? 'bg-royal-900 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    Business &amp; POS ({BUSINESS_DEMO_USERS.length})
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {visibleDemoUsers.map((user) => (
                  <button
                    key={user.id}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleQuickSelect(user)}
                    className="text-left bg-white hover:bg-blue-50/50 border border-slate-200 hover:border-royal-700 rounded-xl p-4 transition-colors cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-royal-700"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display font-bold text-sm text-royal-950 truncate">
                        {user.name}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded inline-flex items-center gap-1 shrink-0 ${
                          user.role === 'OWNER'
                            ? 'bg-amber-100 text-amber-900'
                            : user.role === 'BUSINESS_MANAGER' || user.role === 'MANAGER'
                            ? 'bg-blue-100 text-royal-900'
                            : user.role === 'AUDITOR'
                            ? 'bg-emerald-100 text-emerald-900'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {user.role === 'AUDITOR' && <Eye className="w-3 h-3" />}
                        {user.role.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="mt-1.5 text-xs text-slate-600 flex items-center gap-1.5">
                      {user.moduleAccess === 'BUSINESS' ? (
                        <Store className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      ) : (
                        <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate">
                        {user.businessName
                          ? `${user.businessName} · ${user.branchName}`
                          : user.branchName}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] font-mono text-slate-500 flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">
                        {user.deviceId} · Code: {user.demoAccessCode}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Public Customer Community Chatting (Visible on /login before sign-in) */}
      <section
        id="community-chat"
        className="lg:col-span-12 bg-slate-100 border-t border-slate-200 px-4 sm:px-8 lg:px-14 py-10 scroll-mt-12"
      >
        <div className="max-w-5xl mx-auto">
          <PublicCommunityFeed />
        </div>
      </section>
      <AvalonAnthemControl variant="corner" />
    </div>
  );
};
