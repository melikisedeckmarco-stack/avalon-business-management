import React, { useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  ExternalLink,
  Info,
  PhoneCall,
  Smartphone,
} from 'lucide-react';
import {
  AVALON_PAYMENT_CHANNELS,
  PAYMENT_ACCOUNT_NAME,
  buildAndroidAppIntentUrl,
  isAndroidDevice,
  type PaymentChannel,
} from '../constants/paymentChannels';
import { useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';

interface BankAndMobilePaymentHubProps {
  amountTzs?: number;
  orderRef?: string;
  compact?: boolean;
  showHeading?: boolean;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const BankAndMobilePaymentHub: React.FC<BankAndMobilePaymentHubProps> = ({
  amountTzs,
  orderRef,
  compact = false,
  showHeading = true,
}) => {
  const { t } = useLanguage();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    channel: PaymentChannel;
    action: 'COPY' | 'USSD' | 'APP';
    copied: boolean;
  } | null>(null);

  const handleCopyOnly = async (channel: PaymentChannel) => {
    const ok = await copyTextToClipboard(channel.accountNumber);
    setCopiedId(channel.id);
    setNotice({ channel, action: 'COPY', copied: ok });
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === channel.id ? null : prev));
    }, 2800);
  };

  const handleOpenUssd = async (channel: PaymentChannel) => {
    const ok = await copyTextToClipboard(channel.accountNumber);
    setCopiedId(channel.id);
    setNotice({ channel, action: 'USSD', copied: ok });
    window.location.href = channel.ussdDialHref;
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === channel.id ? null : prev));
    }, 4500);
  };

  const handleOpenApp = async (channel: PaymentChannel) => {
    const ok = await copyTextToClipboard(channel.accountNumber);
    setCopiedId(channel.id);
    setNotice({ channel, action: 'APP', copied: ok });

    const targetUrl = isAndroidDevice()
      ? buildAndroidAppIntentUrl(channel)
      : channel.playStoreUrl;

    window.setTimeout(() => {
      window.location.href = targetUrl;
    }, 120);

    window.setTimeout(() => {
      setCopiedId((prev) => (prev === channel.id ? null : prev));
    }, 4500);
  };

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {showHeading && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3
              className={`font-display font-extrabold text-[#071942] ${
                compact ? 'text-sm sm:text-base' : 'text-xl sm:text-2xl'
              }`}
            >
              {t(
                'Akaunti za Benki & Simu za Malipo',
                'Bank & Mobile Money Payment Accounts'
              )}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              {t(
                `Majina yote ya akaunti yatatokea: `,
                `All account names appear as: `
              )}
              <strong className="text-[#071942] font-extrabold tracking-wide">
                {PAYMENT_ACCOUNT_NAME}
              </strong>
              {amountTzs && amountTzs > 0 ? (
                <>
                  {' '}
                  &middot; {t('Kiasi:', 'Amount:')}{' '}
                  <strong className="text-emerald-700 font-mono">
                    {formatTzs(amountTzs)}
                  </strong>
                </>
              ) : null}
              {orderRef ? (
                <>
                  {' '}
                  &middot; {t('Oda:', 'Order:')}{' '}
                  <strong className="font-mono text-slate-900">#{orderRef}</strong>
                </>
              ) : null}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[#071942] text-[11px] font-extrabold tracking-wide">
            <Building2 className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>{t('JINA:', 'NAME:')} {PAYMENT_ACCOUNT_NAME}</span>
          </span>
        </div>
      )}

      {/* Honest clipboard & auto-launch notice */}
      <div className="p-3 rounded-xl bg-blue-50/80 border border-blue-200 text-[11px] sm:text-xs text-[#071942] flex items-start gap-2.5">
        <Info className="w-4 h-4 text-[#0055a5] shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          {t(
            'Ukibonyeza "Fungua App" au "Lipa USSD", mfumo unanakili (Copy) namba ya akaunti kiotomatiki kwenye simu yako na kufungua app au menyu ya USSD husika. Ikishafunguka, bonyeza Bandika (Paste) kukamilisha malipo kwa usalama.',
            'When you tap "Open App" or "Dial USSD", the system automatically copies the account number to your clipboard and launches the selected app or USSD menu so you can safely paste and pay.'
          )}
        </p>
      </div>

      {/* Live action confirmation toast */}
      {notice && (
        <div
          role="status"
          className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-xs text-emerald-900 flex items-start gap-2.5 animate-fadeIn"
        >
          <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-extrabold">
              {notice.copied
                ? t(
                    `Namba ${notice.channel.accountNumber} (${notice.channel.name}) imenakiliwa!`,
                    `${notice.channel.name} number ${notice.channel.accountNumber} copied!`
                  )
                : t(
                    `Tumia namba ${notice.channel.accountNumber} (${notice.channel.name}).`,
                    `Use ${notice.channel.name} number ${notice.channel.accountNumber}.`
                  )}
            </p>
            <p className="text-[11px] text-emerald-800">
              {notice.action === 'APP'
                ? t(
                    `Inafungua ${notice.channel.appName}... ${notice.channel.instructionsSw}`,
                    `Opening ${notice.channel.appName}... ${notice.channel.instructionsEn}`
                  )
                : notice.action === 'USSD'
                ? t(
                    `Inapiga ${notice.channel.ussdCode}... ${notice.channel.instructionsSw}`,
                    `Dialing ${notice.channel.ussdCode}... ${notice.channel.instructionsEn}`
                  )
                : t(
                    notice.channel.instructionsSw,
                    notice.channel.instructionsEn
                  )}
            </p>
          </div>
        </div>
      )}

      {/* Channel cards grid */}
      <div
        className={`grid grid-cols-1 gap-3 ${
          compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'
        }`}
      >
        {AVALON_PAYMENT_CHANNELS.map((channel) => {
          const isCopied = copiedId === channel.id;
          return (
            <div
              key={channel.id}
              className={`rounded-2xl border ${channel.accentBorder} bg-white shadow-xs overflow-hidden flex flex-col justify-between`}
            >
              <div className={`px-4 py-3 ${channel.accentBg} border-b ${channel.accentBorder} flex items-center justify-between gap-2`}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-9 h-9 rounded-xl ${channel.badgeBg} ${channel.badgeText} flex items-center justify-center shrink-0 font-display font-extrabold text-[10px] tracking-tight`}
                  >
                    {channel.kind === 'BANK' ? (
                      <Building2 className="w-4 h-4" />
                    ) : (
                      <Smartphone className="w-4 h-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <h4 className={`font-display font-extrabold text-sm ${channel.accentText} truncate`}>
                      {channel.name}
                    </h4>
                    <p className="text-[10px] font-bold text-slate-600 uppercase tracking-wider truncate">
                      {channel.appName} &middot; {channel.ussdCode}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-white/80 text-slate-700 border border-slate-200 shrink-0">
                  {channel.kind === 'BANK' ? t('Benki', 'Bank') : t('Simu', 'Mobile')}
                </span>
              </div>

              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      {channel.kind === 'BANK'
                        ? t('Namba ya Akaunti', 'Account Number')
                        : t('Namba ya Simu', 'Phone Number')}
                    </p>
                    <p className="font-mono font-extrabold text-base text-slate-900 tracking-wide truncate tabular-nums">
                      {channel.accountNumber}
                    </p>
                    <p className="text-[11px] font-bold text-[#071942] mt-0.5">
                      {t('Jina:', 'Name:')} {channel.accountName}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyOnly(channel)}
                    className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                      isCopied
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{t('Imenakiliwa', 'Copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{t('Nakili', 'Copy')}</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleOpenUssd(channel)}
                    className="min-h-[40px] px-3 rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <PhoneCall className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t(`USSD ${channel.ussdCode}`, `USSD ${channel.ussdCode}`)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenApp(channel)}
                    className={`min-h-[40px] px-3 rounded-xl ${channel.badgeBg} hover:opacity-90 ${channel.badgeText} text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-opacity cursor-pointer`}
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t('Fungua App', 'Open App')}</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
