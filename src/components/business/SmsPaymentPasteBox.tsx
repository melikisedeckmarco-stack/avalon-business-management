import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardPaste, Smartphone } from 'lucide-react';
import { useLanguage } from '../../i18n.tsx';
import { parseAgentSmsText } from '../../utils/smsParser.ts';

interface SmsPaymentPasteBoxProps {
  onApply: (parsed: {
    method: 'MOBILE_MONEY' | 'BANK';
    amountTzs: number | null;
    reference: string;
    customerPhone: string;
    providerLabel: string;
  }) => void;
  compact?: boolean;
}

const PROVIDER_DISPLAY: Record<string, string> = {
  M_PESA: 'M-Pesa',
  AIRTEL_MONEY: 'Airtel Money',
  YAS_TIGO_PESA: 'Mixx by Yas / Tigo Pesa',
  HALOPESA: 'HaloPesa',
  CRDB: 'CRDB Bank',
  NMB: 'NMB Bank',
};

export const SmsPaymentPasteBox: React.FC<SmsPaymentPasteBoxProps> = ({
  onApply,
  compact = false,
}) => {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [smsText, setSmsText] = useState('');
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);

  const parsed = useMemo(() => {
    if (!smsText.trim()) return null;
    return parseAgentSmsText(smsText);
  }, [smsText]);

  const mappedMethod: 'MOBILE_MONEY' | 'BANK' =
    parsed?.provider === 'CRDB' || parsed?.provider === 'NMB' ? 'BANK' : 'MOBILE_MONEY';

  const handlePasteClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setSmsText(clip);
        setAppliedMsg(null);
      }
    } catch {
      // Clipboard permission unavailable — user can paste manually into textarea
    }
  };

  const handleUseParsed = () => {
    if (!parsed) return;
    const providerLabel = parsed.provider ? PROVIDER_DISPLAY[parsed.provider] || parsed.provider : 'Lipa Namba';
    onApply({
      method: mappedMethod,
      amountTzs: parsed.amountTzs,
      reference: parsed.reference,
      customerPhone: parsed.customerIdentifier,
      providerLabel,
    });
    setAppliedMsg(
      t(
        `Imejazwa kutoka SMS (${providerLabel}${parsed.reference ? ` · ${parsed.reference}` : ''}).`,
        `Filled from SMS (${providerLabel}${parsed.reference ? ` · ${parsed.reference}` : ''}).`
      )
    );
  };

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className={`w-full rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-950 font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
          compact ? 'px-3 py-2 text-xs' : 'px-3.5 py-2.5 text-xs'
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          <Smartphone className="w-3.5 h-3.5 text-emerald-700" />
          <span>{t('Changanua SMS ya Lipa Namba / Benki', 'Scan Lipa Namba / Bank SMS')}</span>
        </span>
        <span className="text-[11px] text-emerald-800">{t('Bandika SMS', 'Paste SMS')}</span>
      </button>
    );
  }

  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-emerald-950 inline-flex items-center gap-1.5">
          <Smartphone className="w-3.5 h-3.5 text-emerald-700" />
          <span>{t('Bandika SMS ya Malipo (M-Pesa / Mixx / Airtel / Benki)', 'Paste Payment SMS')}</span>
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handlePasteClipboard()}
            className="px-2 py-1 rounded-lg bg-white border border-emerald-200 text-[11px] font-semibold text-emerald-900 inline-flex items-center gap-1 cursor-pointer hover:bg-emerald-50"
          >
            <ClipboardPaste className="w-3 h-3" />
            <span>{t('Bandika', 'Paste')}</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="text-[11px] text-slate-500 hover:text-slate-800 font-semibold cursor-pointer"
          >
            {t('Funga', 'Hide')}
          </button>
        </div>
      </div>

      <textarea
        rows={3}
        value={smsText}
        onChange={(e) => {
          setSmsText(e.target.value);
          setAppliedMsg(null);
        }}
        placeholder={t(
          'Mfano: UA94K21LMN Imethibitishwa. Umepokea TZS 25,000 kutoka kwa 0754123456...',
          'Paste confirmation SMS from M-Pesa, Mixx, Airtel Money, HaloPesa, CRDB, or NMB...'
        )}
        className="w-full p-2.5 rounded-lg border border-slate-200 bg-white text-xs font-mono"
      />

      {parsed && (
        <div className="space-y-2">
          {parsed.isSuspiciousPersonalSender && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-2 text-[11px] text-red-800 flex items-start gap-1.5 font-semibold">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{parsed.suspiciousReason}</span>
            </div>
          )}

          {parsed.isPromotionalOrOtp && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 font-semibold">
              {t(
                'Tahadhari: Huu unaonekana kama ujumbe wa OTP au matangazo, si uthibitisho wa malipo.',
                'Warning: This looks like an OTP or promo message, not a payment confirmation.'
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-2 tabular-nums">
            <div className="text-[11px] text-slate-700 space-y-0.5">
              <div>
                <strong>{parsed.provider ? PROVIDER_DISPLAY[parsed.provider] || parsed.provider : t('Mtandao Haujatambulika', 'Unknown Provider')}</strong>
                {parsed.amountTzs ? ` · TZS ${parsed.amountTzs.toLocaleString('en-US')}` : ''}
                {parsed.reference ? ` · Ref: ${parsed.reference}` : ''}
              </div>
              {parsed.customerIdentifier && (
                <div className="text-slate-500">
                  {t('Simu/Akaunti ya Mteja:', 'Customer:')}{' '}
                  <span className="font-mono">{parsed.customerIdentifier}</span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!parsed.amountTzs && !parsed.reference}
              onClick={handleUseParsed}
              className="min-h-[34px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{t('Jaza Kiotomatiki', 'Apply to Payment')}</span>
            </button>
          </div>
        </div>
      )}

      {appliedMsg && (
        <div className="text-[11px] font-semibold text-emerald-800">{appliedMsg}</div>
      )}
    </div>
  );
};
