import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Home,
  LogIn,
  Printer,
  QrCode,
  Share2,
  Store,
  Trophy,
  Wifi,
  X,
} from 'lucide-react';
import avalonEagleLogo from '../assets/avalon-eagle.png';
import { useLanguage } from '../i18n';

export type AvalonQrTarget = 'HOME' | 'SHOP' | 'SPIN' | 'WIFI' | 'LOGIN';

interface AvalonQrShareModalProps {
  onClose: () => void;
  initialTarget?: AvalonQrTarget;
  businessName?: string;
  supportPhone?: string;
}

const TARGET_OPTIONS: Array<{
  id: AvalonQrTarget;
  swTitle: string;
  enTitle: string;
  swDesc: string;
  enDesc: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'HOME',
    swTitle: 'Avalon Moja kwa Moja',
    enTitle: 'Avalon Main Portal',
    swDesc: 'Inampeleka mtu moja kwa moja kwenye tovuti na huduma zote za Avalon',
    enDesc: 'Takes anyone straight to the main Avalon platform & services',
    path: '/',
    icon: Home,
  },
  {
    id: 'SHOP',
    swTitle: 'Duka & Agiza Bidhaa',
    enTitle: 'Order Products Storefront',
    swDesc: 'Inafungua moja kwa moja orodha ya bidhaa za dukani na kuagiza',
    enDesc: 'Opens the live product catalog & order checkout directly',
    path: '/?shop=1',
    icon: Store,
  },
  {
    id: 'SPIN',
    swTitle: 'Mchezo wa Spin',
    enTitle: 'Avalon Spin Game',
    swDesc: 'Inampeleka moja kwa moja kwenye gurudumu la bahati nasibu ya Spin',
    enDesc: 'Opens the live Avalon Spin Lottery wheel directly',
    path: '/spin',
    icon: Trophy,
  },
  {
    id: 'WIFI',
    swTitle: 'Wi-Fi Hotspot',
    enTitle: 'Wi-Fi Hotspot Portal',
    swDesc: 'Inampeleka moja kwa moja kununua au kuweka vocha ya Wi-Fi',
    enDesc: 'Opens the Wi-Fi Hotspot portal & voucher page directly',
    path: '/wifi',
    icon: Wifi,
  },
  {
    id: 'LOGIN',
    swTitle: 'Ingia App (POS / Staff)',
    enTitle: 'Staff / POS Sign In',
    swDesc: 'Inampeleka moja kwa moja kwenye ukurasa wa kuingia mfumo wa ndani',
    enDesc: 'Takes staff directly to the Avalon workspace sign-in screen',
    path: '/login',
    icon: LogIn,
  },
];

export const AvalonQrShareModal: React.FC<AvalonQrShareModalProps> = ({
  onClose,
  initialTarget = 'HOME',
  businessName = 'AVALON INVESTMENT',
  supportPhone = '0613 601 119 / 0747 401 119',
}) => {
  const { t } = useLanguage();
  const [target, setTarget] = useState<AvalonQrTarget>(initialTarget);
  const [baseOrigin, setBaseOrigin] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.origin : ''
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const selectedMeta = useMemo(
    () => TARGET_OPTIONS.find((o) => o.id === target) || TARGET_OPTIONS[0],
    [target]
  );

  const targetUrl = useMemo(() => {
    const cleanOrigin = (baseOrigin || '').trim().replace(/\/+$/, '');
    if (!cleanOrigin) return selectedMeta.path;
    return `${cleanOrigin}${selectedMeta.path}`;
  }, [baseOrigin, selectedMeta.path]);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(targetUrl, {
      width: 560,
      margin: 2,
      color: {
        dark: '#071942',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'H',
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [targetUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleShare = async () => {
    const shareTitle = `${businessName} · ${t(selectedMeta.swTitle, selectedMeta.enTitle)}`;
    const shareText = t(
      `Fungua Avalon moja kwa moja kupitia kiungo hiki: ${targetUrl}`,
      `Open Avalon directly via this link: ${targetUrl}`
    );
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: targetUrl,
        });
        return;
      } catch {
        // User cancelled or unsupported; fallback to WhatsApp
      }
    }
    const waUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
    window.location.href = waUrl;
  };

  const handleDownloadPoster = async () => {
    if (!qrDataUrl || downloading) return;
    setDownloading(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 900;
      canvas.height = 1180;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Background: Clean off-white canvas
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Royal Navy Header Banner
      const grad = ctx.createLinearGradient(0, 0, canvas.width, 250);
      grad.addColorStop(0, '#051330');
      grad.addColorStop(0.5, '#071942');
      grad.addColorStop(1, '#0d2b6b');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, 250);

      // Gold accent stripe
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(0, 244, canvas.width, 8);

      // Title
      ctx.fillStyle = '#fbbf24';
      ctx.font = '800 54px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('AVALON', canvas.width / 2, 108);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 28px sans-serif';
      ctx.fillText(businessName.toUpperCase(), canvas.width / 2, 158);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '500 22px sans-serif';
      ctx.fillText(
        t(selectedMeta.swTitle, selectedMeta.enTitle),
        canvas.width / 2,
        204
      );

      // White card container for QR
      const cardX = 110;
      const cardY = 295;
      const cardW = 680;
      const cardH = 660;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 32);
      ctx.fill();
      ctx.stroke();

      // Draw QR image
      const qrImg = new Image();
      await new Promise<void>((resolve, reject) => {
        qrImg.onload = () => resolve();
        qrImg.onerror = () => reject(new Error('QR image load failed'));
        qrImg.src = qrDataUrl;
      });
      const qrSize = 510;
      ctx.drawImage(qrImg, (canvas.width - qrSize) / 2, cardY + 45, qrSize, qrSize);

      // Scan prompt below QR inside card
      ctx.fillStyle = '#071942';
      ctx.font = '800 28px sans-serif';
      ctx.fillText(
        t('SCAN HAPA KUFUNGUA MOJA KWA MOJA', 'SCAN TO OPEN DIRECTLY'),
        canvas.width / 2,
        cardY + 608
      );

      // Footer info
      ctx.fillStyle = '#475569';
      ctx.font = '600 21px monospace';
      const displayUrl = targetUrl.length > 52 ? `${targetUrl.slice(0, 49)}...` : targetUrl;
      ctx.fillText(displayUrl, canvas.width / 2, 1025);

      ctx.fillStyle = '#071942';
      ctx.font = '700 24px sans-serif';
      ctx.fillText(
        `${t('Msaada / Simu:', 'Support:')} ${supportPhone}`,
        canvas.width / 2,
        1085
      );

      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 18px sans-serif';
      ctx.fillText(
        t(
          'Elekeza kamera ya simu au QR Scanner kwenye msimbo huu',
          'Point your phone camera or QR scanner at this code'
        ),
        canvas.width / 2,
        1130
      );

      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = `avalon-qr-${target.toLowerCase()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 no-print"
        role="dialog"
        aria-modal="true"
        aria-label={t('QR Code ya Moja kwa Moja ya Avalon', 'Direct Avalon QR Code')}
        onClick={onClose}
      >
        <div
          className="bg-white rounded-3xl border border-amber-300/60 shadow-2xl max-w-lg w-full overflow-hidden flex flex-col max-h-[92vh]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="bg-gradient-to-r from-[#051330] via-[#071942] to-[#0d2b6b] text-white px-5 py-4 flex items-center justify-between gap-3 border-b-2 border-amber-400">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={avalonEagleLogo}
                alt="AVALON"
                className="w-10 h-10 rounded-xl border border-amber-400/70 object-cover shrink-0"
              />
              <div className="min-w-0">
                <h2 className="font-display font-extrabold text-sm sm:text-base text-amber-300 flex items-center gap-1.5 truncate">
                  <QrCode className="w-4 h-4 shrink-0" />
                  <span>{t('QR Code ya Moja kwa Moja — AVALON', 'Direct Avalon QR Code')}</span>
                </h2>
                <p className="text-[11px] text-blue-100/90 truncate">
                  {t(
                    'Mtu akiscan na kamera ya simu anaenda moja kwa moja kwenye Avalon',
                    'Scanning opens Avalon directly on any smartphone camera'
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Funga', 'Close')}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
            {/* Destination Selector */}
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-700">
                {t('Chagua mahali QR itampeleka mtu:', 'Choose direct destination:')}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {TARGET_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = target === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTarget(opt.id)}
                      className={`px-2.5 py-2 rounded-xl border text-left text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                        active
                          ? 'bg-[#071942] border-[#071942] text-amber-300 shadow-xs'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{t(opt.swTitle, opt.enTitle)}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500">
                {t(selectedMeta.swDesc, selectedMeta.enDesc)}
              </p>
            </div>

            {/* Scannable QR Preview Card */}
            <div className="rounded-2xl bg-gradient-to-b from-[#071942] to-[#0b2459] p-5 text-center space-y-3 border border-amber-400/40 shadow-inner">
              <div className="text-[11px] font-bold tracking-wider uppercase text-amber-300">
                {businessName} · {t(selectedMeta.swTitle, selectedMeta.enTitle)}
              </div>

              <div className="inline-flex p-3 rounded-2xl bg-white border-4 border-amber-400 shadow-xl">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`QR ${targetUrl}`}
                    className="w-48 h-48 sm:w-52 sm:h-52 block rounded-lg"
                  />
                ) : (
                  <div className="w-48 h-48 flex items-center justify-center text-xs font-mono text-slate-400">
                    QR...
                  </div>
                )}
              </div>

              <div className="text-xs font-bold text-white">
                {t(
                  'Elekeza kamera ya simu hapa — inafunguka moja kwa moja!',
                  'Point your phone camera here — opens immediately!'
                )}
              </div>
            </div>

            {/* Editable Live URL + Copy */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-semibold">
                  {t('Kiungo kilicho ndani ya QR (URL):', 'Encoded Avalon URL:')}
                </span>
                {typeof window !== 'undefined' &&
                  baseOrigin !== window.location.origin && (
                    <button
                      type="button"
                      onClick={() => setBaseOrigin(window.location.origin)}
                      className="text-amber-700 font-bold hover:underline cursor-pointer"
                    >
                      {t('Rudisha URL halisi', 'Reset to current URL')}
                    </button>
                  )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  value={baseOrigin}
                  onChange={(e) => setBaseOrigin(e.target.value)}
                  aria-label="Avalon Domain URL"
                  className="flex-1 h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#071942]"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="h-10 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-[#071942] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700">{t('Imenakiliwa', 'Copied')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>{t('Nakili', 'Copy')}</span>
                    </>
                  )}
                </button>
                <a
                  href={targetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={t('Fungua link', 'Open link')}
                  className="h-10 w-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[#071942] flex items-center justify-center shrink-0"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
              <div className="text-[11px] font-mono text-slate-500 truncate px-1">
                {targetUrl}
              </div>
            </div>

            {/* Primary Actions: Download PNG Poster, Print, Share */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                disabled={!qrDataUrl || downloading}
                onClick={() => void handleDownloadPoster()}
                className="min-h-[44px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#071942] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-xs"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{t('Pakua Bango (PNG)', 'Download PNG')}</span>
              </button>

              <button
                type="button"
                disabled={!qrDataUrl}
                onClick={() => window.print()}
                className="min-h-[44px] px-3 rounded-xl bg-[#071942] hover:bg-[#0d2b6b] disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Printer className="w-4 h-4 text-amber-300 shrink-0" />
                <span>{t('Chapisha (Print)', 'Print Poster')}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleShare()}
                className="min-h-[44px] px-3 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Share2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{t('Tuma / Shiriki', 'Share Link')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated Full-Page Printable Counter Poster */}
      {qrDataUrl && (
        <div className="hidden print:flex fixed inset-0 z-[99999] bg-white text-black flex-col items-center justify-center p-10 text-center">
          <div className="border-4 border-[#071942] rounded-3xl p-8 max-w-md w-full space-y-5 bg-white">
            <div className="bg-[#071942] text-white rounded-2xl p-4 space-y-1">
              <div className="text-2xl font-extrabold tracking-widest text-amber-400">
                AVALON
              </div>
              <div className="text-sm font-bold">{businessName}</div>
              <div className="text-xs text-blue-200">
                {t(selectedMeta.swTitle, selectedMeta.enTitle)}
              </div>
            </div>

            <div className="flex justify-center">
              <div className="p-3 border-2 border-amber-500 rounded-2xl bg-white">
                <img
                  src={qrDataUrl}
                  alt={`Print QR ${targetUrl}`}
                  className="w-64 h-64 block"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-base font-extrabold text-[#071942]">
                {t('SCAN HAPA KUFUNGUA AVALON MOJA KWA MOJA', 'SCAN TO OPEN AVALON DIRECTLY')}
              </div>
              <div className="text-xs text-slate-600">{t(selectedMeta.swDesc, selectedMeta.enDesc)}</div>
              <div className="text-xs font-mono text-slate-700 break-all pt-1">{targetUrl}</div>
              <div className="text-xs font-bold text-[#071942] pt-2">
                {t('Simu / Msaada:', 'Support:')} {supportPhone}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
