import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  Stamp,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n';
import {
  buildAvalonSealSvgMarkup,
  downloadAvalonSealPng,
  downloadAvalonSealSvg,
  type OwnerSealSecretPayload,
  type SealVariant,
} from '../utils/avalonSeal';

interface AvalonOfficialSealProps {
  variant?: SealVariant;
  size?: number;
  rotateDeg?: number;
  className?: string;
  ownerPrivateMark?: {
    registrySerial: string;
    hexSignature: string;
    integrityTag: string;
  } | null;
}

export const AvalonOfficialSeal: React.FC<AvalonOfficialSealProps> = ({
  variant = 'gold_navy',
  size = 180,
  rotateDeg = 0,
  className = '',
  ownerPrivateMark = null,
}) => {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const markup = useMemo(
    () =>
      buildAvalonSealSvgMarkup({
        variant,
        size,
        rotateDeg,
        idPrefix: `av-seal-${reactId}-${variant}`,
        ownerPrivateMark,
      }),
    [ownerPrivateMark, reactId, rotateDeg, size, variant]
  );

  return (
    <div
      className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
};

interface AvalonSealModalProps {
  isOpen: boolean;
  onClose: () => void;
  canRevealHiddenKey?: boolean;
  authFetch?: (url: string, options?: RequestInit) => Promise<Response>;
}

export const AvalonSealModal: React.FC<AvalonSealModalProps> = ({
  isOpen,
  onClose,
  canRevealHiddenKey = false,
  authFetch,
}) => {
  const { t } = useLanguage();
  const [variant, setVariant] = useState<SealVariant>('gold_navy');
  const [paperMode, setPaperMode] = useState<'paper' | 'navy'>('navy');
  const [tilted, setTilted] = useState(false);
  const [edition, setEdition] = useState<'public' | 'owner'>('public');
  const [downloadingPng, setDownloadingPng] = useState(false);
  const [downloadingSvg, setDownloadingSvg] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [showKeyDetails, setShowKeyDetails] = useState(false);
  const [ownerSecret, setOwnerSecret] = useState<OwnerSealSecretPayload | null>(null);
  const [loadingSecret, setLoadingSecret] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !canRevealHiddenKey || ownerSecret) return;
    let cancelled = false;
    setLoadingSecret(true);
    const fetcher = authFetch ?? ((url: string, opts?: RequestInit) => fetch(url, { ...opts, credentials: 'include' }));
    void fetcher('/api/owner/seal-secret')
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as OwnerSealSecretPayload;
      })
      .then((data) => {
        if (!cancelled && data && data.registrySerial) {
          setOwnerSecret(data);
        }
      })
      .catch(() => {
        // Keep clean public seal if secret route unavailable
      })
      .finally(() => {
        if (!cancelled) setLoadingSecret(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authFetch, canRevealHiddenKey, isOpen, ownerSecret]);

  if (!isOpen) return null;

  const rotateDeg = tilted ? -12 : 0;
  const activePrivateMark =
    canRevealHiddenKey && edition === 'owner' && ownerSecret
      ? {
          registrySerial: ownerSecret.registrySerial,
          hexSignature: ownerSecret.hexSignature,
          integrityTag: ownerSecret.integrityTag,
        }
      : null;

  const handleCopyAuth = async () => {
    if (!ownerSecret) return;
    try {
      await navigator.clipboard.writeText(ownerSecret.authCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setFeedback(ownerSecret.authCode);
    }
  };

  const handleDownloadPng = async () => {
    setDownloadingPng(true);
    setFeedback(null);
    try {
      await downloadAvalonSealPng(variant, rotateDeg, 1024, activePrivateMark);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t('Imeshindwa kupakua PNG.', 'Failed to download PNG.'));
    } finally {
      setDownloadingPng(false);
    }
  };

  const handleDownloadSvg = async () => {
    setDownloadingSvg(true);
    setFeedback(null);
    try {
      await downloadAvalonSealSvg(variant, rotateDeg, activePrivateMark);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t('Imeshindwa kupakua SVG.', 'Failed to download SVG.'));
    } finally {
      setDownloadingSvg(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={t('Muhuri Rasmi wa AVALON', 'AVALON Official Seal')}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-[#071942] via-[#0c265f] to-[#071942] text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#071942] flex items-center justify-center shrink-0 shadow-sm">
              <Stamp className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-extrabold text-base text-amber-300 tracking-wide truncate">
                {t('MUHURI RASMI WA AVALON', 'AVALON OFFICIAL SEAL')}
              </h2>
              <p className="text-[11px] text-blue-100/85 truncate">
                {canRevealHiddenKey
                  ? t('Paneli ya Siri ya Mmiliki (Owner Only)', 'Private Owner Seal Studio')
                  : t('Muhuri wa Hati & Risiti', 'Official Document Seal')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Funga', 'Close')}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div
            className={`relative rounded-2xl border p-6 flex items-center justify-center transition-colors ${
              paperMode === 'paper'
                ? 'bg-[radial-gradient(circle_at_top,#ffffff,#f1f5f9)] border-slate-200'
                : 'bg-[radial-gradient(circle_at_top,#0f2a66,#050f26)] border-[#071942]'
            }`}
          >
            <AvalonOfficialSeal
              variant={variant}
              size={224}
              rotateDeg={rotateDeg}
              ownerPrivateMark={activePrivateMark}
              className="drop-shadow-lg transition-transform duration-300"
            />
            <button
              type="button"
              onClick={() => setPaperMode((p) => (p === 'paper' ? 'navy' : 'paper'))}
              className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-white/90 hover:bg-white border border-slate-300 text-[11px] font-bold text-slate-700 cursor-pointer shadow-xs"
            >
              {paperMode === 'paper' ? t('Mandhari: Nyeupe', 'Paper: Light') : t('Mandhari: Navy', 'Paper: Navy')}
            </button>
            <button
              type="button"
              onClick={() => setTilted((prev) => !prev)}
              className="absolute bottom-3 right-3 px-2.5 py-1 rounded-lg bg-white/90 hover:bg-white border border-slate-300 text-[11px] font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer shadow-xs"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{tilted ? t('Mtelemko -12°', 'Tilt -12°') : t('Sawa 0°', 'Straight 0°')}</span>
            </button>
          </div>

          {canRevealHiddenKey && ownerSecret && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                {t('Toleo la Muhuri', 'Seal Edition')}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEdition('public')}
                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                    edition === 'public'
                      ? 'bg-[#071942] text-amber-300 border-amber-400'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  {t('Toleo la Umma (Bila Code)', 'Public Seal (No Code)')}
                </button>
                <button
                  type="button"
                  onClick={() => setEdition('owner')}
                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    edition === 'owner'
                      ? 'bg-[#071942] text-amber-300 border-amber-400'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  <Lock className="w-3 h-3" />
                  <span>{t('Toleo la Owner (Siri)', 'Owner Private Edition')}</span>
                </button>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              {t('Aina ya Muhuri', 'Stamp Style')}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'gold_navy', label: t('Dhahabu & Navy', 'Gold & Navy'), dot: 'bg-[#071942] ring-amber-400' },
                  { id: 'royal_blue', label: t('Wino wa Bluu', 'Royal Blue Ink'), dot: 'bg-blue-800 ring-blue-300' },
                  { id: 'crimson_red', label: t('Wino Mwekundu', 'Crimson Red Ink'), dot: 'bg-red-800 ring-red-300' },
                ] as Array<{ id: SealVariant; label: string; dot: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setVariant(item.id);
                    setPaperMode(item.id === 'gold_navy' ? 'navy' : 'paper');
                  }}
                  className={`min-h-[42px] px-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    variant === item.id
                      ? 'bg-[#071942] text-amber-300 border-amber-400 shadow-sm'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  <span className={`w-2.5 h-2.5 rounded-full ring-2 shrink-0 ${item.dot}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={downloadingPng}
              onClick={() => void handleDownloadPng()}
              className="min-h-[44px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-[#071942] font-extrabold text-xs inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>{downloadingPng ? t('Inaandaa PNG...', 'Exporting...') : t('Pakua PNG (Bila Mandhari)', 'Download PNG (Transparent)')}</span>
            </button>
            <button
              type="button"
              disabled={downloadingSvg}
              onClick={() => void handleDownloadSvg()}
              className="min-h-[44px] px-4 rounded-xl bg-[#071942] hover:bg-[#0c265f] disabled:opacity-60 text-amber-300 font-extrabold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <FileCode2 className="w-4 h-4 shrink-0" />
              <span>{downloadingSvg ? t('Inaandaa SVG...', 'Exporting...') : t('Pakua SVG (Kwa Printer)', 'Download SVG (Vector)')}</span>
            </button>
          </div>

          {canRevealHiddenKey && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0" />
                  <span className="font-bold text-[#071942] truncate">
                    {t('Code ya Siri ya Mmiliki (Owner Only)', 'Owner-Only Seal Registry Key')}
                  </span>
                </div>
                {ownerSecret && (
                  <button
                    type="button"
                    onClick={() => void handleCopyAuth()}
                    className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-[11px] font-bold text-[#071942] inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCode ? t('Imenakiliwa', 'Copied') : t('Nakili', 'Copy')}</span>
                  </button>
                )}
              </div>

              {loadingSecret ? (
                <div className="flex items-center justify-center gap-2 py-2 text-[11px] text-amber-800 font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{t('Inahakiki ruhusa ya Owner...', 'Verifying Owner access...')}</span>
                </div>
              ) : ownerSecret ? (
                <>
                  <div className="font-mono text-xs font-extrabold text-[#071942] bg-white rounded-xl border border-amber-200/80 px-3 py-2 text-center tracking-wider">
                    {showKeyDetails ? ownerSecret.authCode : '••••-••••-•••••••-••••'}
                  </div>
                  <div className="pt-1 border-t border-amber-200/70">
                    <button
                      type="button"
                      onClick={() => setShowKeyDetails((prev) => !prev)}
                      className="text-[11px] font-bold text-amber-900 hover:text-[#071942] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {showKeyDetails ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <Lock className="w-3 h-3 opacity-70" />
                      <span>
                        {showKeyDetails
                          ? t('Ficha Code ya Siri', 'Hide Secret Key Details')
                          : t('Onyesha Code ya Siri', 'Reveal Secret Key Details')}
                      </span>
                    </button>
                    {showKeyDetails && (
                      <div className="mt-2 rounded-xl bg-[#071942] text-blue-100 p-3 space-y-1 text-[11px] leading-relaxed">
                        <div className="font-mono text-amber-300 font-bold">
                          {ownerSecret.registrySerial} &nbsp;|&nbsp; HEX: {ownerSecret.hexSignature}
                        </div>
                        <p>{t(ownerSecret.noteSw, ownerSecret.noteEn)}</p>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="text-[11px] text-amber-900/80">
                  {t('Code hii inapatikana kwa akaunti ya Owner pekee.', 'This code is restricted to the Owner account.')}
                </div>
              )}
            </div>
          )}

          {feedback && (
            <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 font-medium">
              {feedback}
            </div>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed">
            {t(
              'Risiti za wateja na tovuti ya umma zinatumia toleo safi la muhuri bila code ya siri. Code ya siri inaonekana na kupakuliwa na Owner pekee.',
              'Customer receipts and public pages always use the clean seal without the private registry code. Only the Owner can view or export the private marked edition.'
            )}
          </p>
        </div>
      </div>
    </div>
  );
};
