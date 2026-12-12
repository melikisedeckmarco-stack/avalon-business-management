import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Eye,
  LockKeyhole,
  ShieldCheck,
  Smartphone,
  Store,
  WifiOff,
} from 'lucide-react';
import { BUSINESS_DEMO_USERS } from '../data/businessDemoData.ts';
import { DEMO_USERS } from '../data/demoData';
import type { UserAccount } from '../types';
import { BrandMark } from './BrandMark';

interface LoginScreenProps {
  onLoginSuccess: (payload: { token: string; user: UserAccount }) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onLoginSuccess }) => {
  const [demoModeAllowed, setDemoModeAllowed] = useState(true);
  const [email, setEmail] = useState(DEMO_USERS[0].email);
  const [accessCode, setAccessCode] = useState(
    DEMO_USERS[0].demoAccessCode || ''
  );
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [demoTab, setDemoTab] = useState<'MONEY' | 'BUSINESS'>('MONEY');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/runtime-mode')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { demoModeAllowed?: boolean } | null) => {
        if (!active || !data) return;
        if (data.demoModeAllowed === false) {
          setDemoModeAllowed(false);
          setEmail('');
          setAccessCode('');
        }
      })
      .catch(() => {
        // Fallback keeps demo UI only in non-production preview
      });
    return () => {
      active = false;
    };
  }, []);

  const performLogin = async (
    loginEmail: string,
    loginCode: string,
    loginMfaCode?: string
  ) => {
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail,
          accessCode: loginCode,
          ...(loginMfaCode ? { mfaCode: loginMfaCode } : {}),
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
      if (!res.ok || !data.token || !data.user) {
        setError(data.error || 'Could not authenticate employee.');
        return;
      }
      onLoginSuccess({ token: data.token, user: data.user });
    } catch {
      setError(
        'Unable to reach the AVALON server. Check your connection and try again.'
      );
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

  const visibleDemoUsers = demoTab === 'MONEY' ? DEMO_USERS : BUSINESS_DEMO_USERS;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:grid lg:grid-cols-12">
      {/* Royal Blue Executive Brand Panel */}
      <aside className="lg:col-span-5 bg-royal-950 text-white px-6 py-8 sm:px-10 lg:px-12 lg:py-12 flex flex-col justify-between">
        <div>
          <BrandMark
            variant="light"
            title="AVALON SYSTEM"
            subtitle="Money Services & Multi-Business POS"
          />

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
          </div>
        </div>

        <div className="mt-8 pt-6 border-t border-white/10 space-y-3 text-xs text-blue-100/80">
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
            DEMO ENVIRONMENT · Sample figures stored in local SQLite via Express
            API · No live telco, bank, or cloud payment APIs connected.
          </div>
        </div>
      </aside>

      {/* Login Form + Demo Role Switcher */}
      <main className="lg:col-span-7 px-4 py-8 sm:px-8 lg:px-14 lg:py-12 flex items-center justify-center">
        <div className="w-full max-w-xl space-y-7">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-5 border-b border-slate-100">
              <div>
                <h2 className="font-display text-xl font-bold text-royal-950">
                  Staff Sign In
                </h2>
                <p className="text-sm text-slate-500 mt-0.5">
                  {demoModeAllowed
                    ? 'Demo Environment · Server-verified session per employee device'
                    : 'Production Environment · Server-verified session per employee device'}
                </p>
              </div>
              {demoModeAllowed && (
                <span className="text-xs font-mono font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md">
                  DEMO DATA
                </span>
              )}
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Employee Email
                </label>
                <input
                  id="login-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-royal-700 focus:border-royal-700"
                  placeholder="name@avalonmoney.co.tz"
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
                disabled={isSubmitting}
                className="w-full min-h-[48px] bg-royal-900 hover:bg-royal-800 disabled:opacity-60 text-white font-semibold text-sm rounded-xl px-5 py-3 flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>
                  {isSubmitting
                    ? 'Verifying Credentials...'
                    : 'Sign In to Workspace'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>

          {/* Instant Demo Role Cards (Hidden in production mode) */}
          {demoModeAllowed && (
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
    </div>
  );
};
