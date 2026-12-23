import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  Lock,
  Printer,
  ShieldCheck,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';
import {
  downloadAvalonPlaybookPdf,
  PLAYBOOK_ALLOCATION,
  PLAYBOOK_SECRET_LAWS,
  PLAYBOOK_STEPS,
  type PlaybookPdfLang,
} from '../utils/avalonPlaybookPdf';

interface AvalonBusinessPlaybookModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type PlaybookTab = 'ALLOCATION' | 'ROADMAP' | 'SECRETS';

export const AvalonBusinessPlaybookModal: React.FC<AvalonBusinessPlaybookModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { t } = useLanguage();
  const [viewLang, setViewLang] = useState<PlaybookPdfLang>('both');
  const [activeTab, setActiveTab] = useState<PlaybookTab>('ALLOCATION');
  const [capitalInput, setCapitalInput] = useState<string>('20000000');

  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const parsedCapital = Math.max(100_000, Number(capitalInput.replace(/[^\d]/g, '')) || 20_000_000);
  const showSw = viewLang === 'sw' || viewLang === 'both';
  const showEn = viewLang === 'en' || viewLang === 'both';

  const biText = (sw: string, en: string) => {
    if (viewLang === 'sw') return sw;
    if (viewLang === 'en') return en;
    return `${sw} · ${en}`;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 print:static print:p-0 print:block"
      role="dialog"
      aria-modal="true"
      aria-label="Mwongozo na Siri za Biashara (AVALON Business Playbook)"
    >
      <div
        className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs print:hidden"
        onClick={onClose}
      />

      <div className="relative z-10 w-full max-w-4xl max-h-[90vh] print:max-h-none bg-white rounded-2xl border border-slate-200 shadow-2xl print:shadow-none print:border-0 overflow-hidden flex flex-col">
        {/* Royal Navy Executive Header */}
        <div className="bg-[#071942] text-white px-5 py-4 sm:px-6 border-b border-amber-400/25 flex items-start sm:items-center justify-between gap-3 shrink-0 print:bg-white print:text-[#071942] print:border-b-2 print:border-[#071942]">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#071942] flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-amber-300 print:text-amber-700">
                AVALON ACADEMY · MWONGOZO & FOUNDER PLAYBOOK (SW + EN)
              </div>
              <h2 className="font-display text-base sm:text-xl font-extrabold leading-tight">
                {biText(
                  'Sheria, Hatua 7 & Siri za Kuanzisha Biashara (TZS 20M)',
                  '7-Step Blueprint & Secret Laws to Launch From Scratch'
                )}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('Funga', 'Close')}
            className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0 print:hidden"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action & Tab Strip */}
        <div className="px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0 print:hidden">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/75 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('ALLOCATION')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap transition-colors ${
                activeTab === 'ALLOCATION'
                  ? 'bg-white text-[#071942] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {viewLang === 'en' ? '1. 20M Split' : viewLang === 'sw' ? '1. Mpango wa 20M' : '1. Mpango / Split'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ROADMAP')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap transition-colors ${
                activeTab === 'ROADMAP'
                  ? 'bg-white text-[#071942] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {viewLang === 'en' ? '2. 7-Step Roadmap' : viewLang === 'sw' ? '2. Hatua 7' : '2. Hatua 7 / Steps'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('SECRETS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap transition-colors ${
                activeTab === 'SECRETS'
                  ? 'bg-white text-[#071942] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {viewLang === 'en' ? '3. 10 Secret Laws' : viewLang === 'sw' ? '3. Siri 10' : '3. Siri 10 / Laws'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Bilingual Language Switcher (Default: SW + EN) */}
            <div className="inline-flex rounded-xl bg-slate-200/80 p-1 text-[11px] font-bold">
              {(
                [
                  { id: 'both', label: 'SW + EN' },
                  { id: 'sw', label: 'SW' },
                  { id: 'en', label: 'EN' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setViewLang(opt.id)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                    viewLang === opt.id
                      ? 'bg-[#071942] text-amber-300 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => downloadAvalonPlaybookPdf(parsedCapital, viewLang)}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#071942] hover:bg-[#0e2a66] text-amber-300 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs whitespace-nowrap"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>
                {viewLang === 'both'
                  ? 'Pakua PDF (SW + EN)'
                  : viewLang === 'en'
                  ? 'Download PDF (EN)'
                  : 'Pakua PDF (SW)'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[38px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-[#071942] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Printer className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{biText('Chapisha', 'Print')}</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {/* Tab 1: Capital Calculator & Split */}
          <div className={`${activeTab === 'ALLOCATION' ? 'block' : 'hidden print:block'} space-y-5`}>
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="font-display text-base font-extrabold text-[#071942]">
                    {biText(
                      'Mgawanyo wa Kisheria wa Mkopo / Mtaji Wako',
                      'Safe Capital Allocation Blueprint'
                    )}
                  </h3>
                  {showSw && (
                    <p className="text-xs text-slate-700">
                      Kosa kubwa ni kumwaga 20M yote kwenye kodi na stoki siku ya 1. Gawa hivi ili biashara isife kwenye miezi 6 ya mwanzo:
                    </p>
                  )}
                  {showEn && (
                    <p className="text-xs text-slate-500">
                      Never dump 100% into rent and inventory on Day 1. Split your capital like this to survive the first 6 months:
                    </p>
                  )}
                </div>

                <div className="shrink-0">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {biText('Mtaji / Mkopo (TZS):', 'Capital / Loan (TZS):')}
                  </label>
                  <input
                    type="number"
                    min={100000}
                    step={500000}
                    value={capitalInput}
                    onChange={(e) => setCapitalInput(e.target.value)}
                    className="w-44 h-10 px-3 rounded-xl border border-slate-300 bg-white font-mono font-bold text-sm text-[#071942] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#071942]"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {PLAYBOOK_ALLOCATION.map((item) => {
                const amount = (parsedCapital * item.pct) / 100;
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-extrabold text-amber-700 tabular-nums">
                        {item.pct}%
                      </span>
                      <span className="font-mono text-sm sm:text-base font-extrabold text-[#071942] tabular-nums">
                        {formatTzs(amount)}
                      </span>
                    </div>
                    <h4 className="font-display font-bold text-sm text-[#071942]">
                      {biText(item.titleSw, item.titleEn)}
                    </h4>
                    {showSw && (
                      <p className="text-xs text-slate-700 leading-relaxed">{item.ruleSw}</p>
                    )}
                    {showEn && (
                      <p className="text-xs text-slate-500 leading-relaxed">{item.ruleEn}</p>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="rounded-2xl bg-[#071942] text-white p-4 sm:p-5 flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-blue-100 leading-relaxed space-y-1">
                {showSw && (
                  <p>
                    <strong className="text-amber-300">Sheria Maalum kwa Mtumishi wa Serikali:</strong>{' '}
                    Hakikisha baada ya makato ya mkopo wa 20M kwenye mshahara, baki lako linakutosha kuishi miezi 12 bila kugusa hata TZS 100 ya biashara. Mshahara ukulinde wewe, duka lijikuze lenyewe.
                  </p>
                )}
                {showEn && (
                  <p className={showSw ? 'text-blue-200/85 text-xs' : ''}>
                    <strong className="text-amber-300">Civil Servant Golden Rule:</strong>{' '}
                    Ensure your remaining salary after loan deductions covers your personal living for 12 months without touching a single shilling of shop money.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Tab 2: 7-Step Roadmap */}
          <div className={`${activeTab === 'ROADMAP' ? 'block' : 'hidden print:block'} space-y-4`}>
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-display text-base sm:text-lg font-extrabold text-[#071942]">
                  {biText(
                    'Hatua 7 Kutoka Sifuri Hadi Biashara Ikajitegemea',
                    '7-Step Roadmap From Scratch to Independence'
                  )}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {biText(
                    'Fuata mpangilio huu hatua kwa hatua — usiruke hatua.',
                    'Follow these stages in exact order without skipping safeguards.'
                  )}
                </p>
              </div>
              <TrendingUp className="w-5 h-5 text-[#071942] shrink-0" />
            </div>

            <div className="divide-y divide-slate-200">
              {PLAYBOOK_STEPS.map((step) => (
                <div key={step.stepNumber} className="py-4 first:pt-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-extrabold text-[#071942]">
                      {step.stepNumber}.
                    </span>
                    <h4 className="font-display font-extrabold text-sm sm:text-base text-[#071942]">
                      {biText(step.titleSw, step.titleEn)}
                    </h4>
                    <span className="text-slate-300" aria-hidden="true">&middot;</span>
                    <span className="font-semibold text-amber-700">
                      {biText(step.phaseSw, step.phaseEn)}
                    </span>
                  </div>

                  {showSw && (
                    <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                      {step.summarySw}
                    </p>
                  )}
                  {showEn && (
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {step.summaryEn}
                    </p>
                  )}

                  {showSw && (
                    <ul className="space-y-1.5 pl-1">
                      {step.rulesSw.map((rule, i) => (
                        <li key={`sw-${i}`} className="flex items-start gap-2 text-xs text-slate-700 leading-relaxed">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>{rule}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {showEn && (
                    <ul className="space-y-1.5 pl-1">
                      {step.rulesEn.map((rule, i) => (
                        <li key={`en-${i}`} className="flex items-start gap-2 text-xs text-slate-500 leading-relaxed">
                          <CheckCircle2 className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
                          <span>{rule}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="rounded-xl bg-amber-50/80 border border-amber-200/80 px-3 py-2 text-xs text-[#071942] flex items-start gap-2">
                    <Wallet className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      {showSw && (
                        <div>
                          <strong>AVALON (SW):</strong> {step.avalonActionSw}
                        </div>
                      )}
                      {showEn && (
                        <div className={showSw ? 'text-slate-600' : ''}>
                          <strong>AVALON (EN):</strong> {step.avalonActionEn}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Tab 3: 10 Secret Laws */}
          <div className={`${activeTab === 'SECRETS' ? 'block' : 'hidden print:block'} space-y-4`}>
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-display text-base sm:text-lg font-extrabold text-[#071942]">
                  {biText(
                    'Siri 10 Ambazo Wafanyabiashara Waliofanikiwa Hawakwambii Wazi',
                    '10 Unspoken Business Secrets Successful Merchants Live By'
                  )}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {biText(
                    'Hizi ndizo sheria za mtaani zinazotofautisha anayefunga duka baada ya mwaka mmoja na anayemiliki matawi mengi.',
                    'Real-world principles separating businesses that survive and multiply from those that vanish.'
                  )}
                </p>
              </div>
              <Lock className="w-5 h-5 text-amber-600 shrink-0" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {PLAYBOOK_SECRET_LAWS.map((law) => (
                <div
                  key={law.num}
                  className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5"
                >
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-xs font-extrabold text-amber-700 tabular-nums mt-0.5">
                      {law.num}.
                    </span>
                    <h4 className="font-display font-bold text-sm text-[#071942]">
                      {biText(law.titleSw, law.titleEn)}
                    </h4>
                  </div>
                  {showSw && (
                    <p className="text-xs text-slate-700 leading-relaxed">{law.bodySw}</p>
                  )}
                  {showEn && (
                    <p className="text-xs text-slate-500 leading-relaxed">{law.bodyEn}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
