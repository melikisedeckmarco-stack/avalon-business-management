export interface PaymentChannel {
  id: 'NMB' | 'EQUITY' | 'CRDB' | 'MPESA' | 'HALOPESA';
  kind: 'BANK' | 'MOBILE';
  name: string;
  shortName: string;
  appName: string;
  accountNumber: string;
  accountName: string;
  ussdCode: string;
  ussdDialHref: string;
  androidPackage: string;
  playStoreUrl: string;
  accentBg: string;
  accentText: string;
  accentBorder: string;
  badgeBg: string;
  badgeText: string;
  instructionsSw: string;
  instructionsEn: string;
}

export const PAYMENT_ACCOUNT_NAME = 'MERKISEDECK';

export const AVALON_PAYMENT_CHANNELS: PaymentChannel[] = [
  {
    id: 'NMB',
    kind: 'BANK',
    name: 'NMB Bank',
    shortName: 'NMB',
    appName: 'NMB Mkononi',
    accountNumber: '30310076487',
    accountName: PAYMENT_ACCOUNT_NAME,
    ussdCode: '*150*66#',
    ussdDialHref: 'tel:*150*66%23',
    androidPackage: 'com.nmb10.eclectics',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.nmb10.eclectics',
    accentBg: 'bg-blue-50',
    accentText: 'text-[#0055a5]',
    accentBorder: 'border-blue-200',
    badgeBg: 'bg-[#0055a5]',
    badgeText: 'text-white',
    instructionsSw: 'Chagua Tuma Pesa > Benki ya NMB > Bandika (Paste) namba ya akaunti 30310076487 (MERKISEDECK).',
    instructionsEn: 'Select Send Money > NMB Bank > Paste account number 30310076487 (MERKISEDECK).',
  },
  {
    id: 'EQUITY',
    kind: 'BANK',
    name: 'Equity Bank',
    shortName: 'EQUITY',
    appName: 'Equity Mobile',
    accountNumber: '3017111380158',
    accountName: PAYMENT_ACCOUNT_NAME,
    ussdCode: '*150*07#',
    ussdDialHref: 'tel:*150*07%23',
    androidPackage: 'ke.co.equitygroup.equitymobile',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=ke.co.equitygroup.equitymobile',
    accentBg: 'bg-amber-50',
    accentText: 'text-[#7c2d12]',
    accentBorder: 'border-amber-200',
    badgeBg: 'bg-[#a32638]',
    badgeText: 'text-white',
    instructionsSw: 'Chagua Tuma Pesa > Equity Account > Bandika (Paste) namba 3017111380158 (MERKISEDECK).',
    instructionsEn: 'Select Send Money > Equity Account > Paste account number 3017111380158 (MERKISEDECK).',
  },
  {
    id: 'CRDB',
    kind: 'BANK',
    name: 'CRDB Bank',
    shortName: 'CRDB',
    appName: 'CRDB SimBanking',
    accountNumber: '0152891261800',
    accountName: PAYMENT_ACCOUNT_NAME,
    ussdCode: '*150*03#',
    ussdDialHref: 'tel:*150*03%23',
    androidPackage: 'apps.crdbbank.com.mobapp',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=apps.crdbbank.com.mobapp',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    accentBorder: 'border-emerald-200',
    badgeBg: 'bg-[#007a3d]',
    badgeText: 'text-white',
    instructionsSw: 'Chagua Tuma Pesa > Akaunti ya CRDB > Bandika (Paste) namba 0152891261800 (MERKISEDECK).',
    instructionsEn: 'Select Transfer > CRDB Account > Paste account number 0152891261800 (MERKISEDECK).',
  },
  {
    id: 'MPESA',
    kind: 'MOBILE',
    name: 'Vodacom M-Pesa',
    shortName: 'M-Pesa',
    appName: 'M-Pesa App',
    accountNumber: '0747401119',
    accountName: PAYMENT_ACCOUNT_NAME,
    ussdCode: '*150*00#',
    ussdDialHref: 'tel:*150*00%23',
    androidPackage: 'com.vodacom.mpesa.tanzania',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.vodacom.mpesa.tanzania',
    accentBg: 'bg-rose-50',
    accentText: 'text-rose-800',
    accentBorder: 'border-rose-200',
    badgeBg: 'bg-[#e60000]',
    badgeText: 'text-white',
    instructionsSw: 'Chagua Tuma Pesa > Bandika (Paste) namba 0747401119 (MERKISEDECK).',
    instructionsEn: 'Select Send Money > Paste phone number 0747401119 (MERKISEDECK).',
  },
  {
    id: 'HALOPESA',
    kind: 'MOBILE',
    name: 'Halotel HaloPesa',
    shortName: 'HaloPesa',
    appName: 'HaloPesa App',
    accountNumber: '0613601119',
    accountName: PAYMENT_ACCOUNT_NAME,
    ussdCode: '*150*88#',
    ussdDialHref: 'tel:*150*88%23',
    androidPackage: 'com.halopesa',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.halopesa',
    accentBg: 'bg-orange-50',
    accentText: 'text-orange-800',
    accentBorder: 'border-orange-200',
    badgeBg: 'bg-[#f36f21]',
    badgeText: 'text-white',
    instructionsSw: 'Chagua Tuma Pesa > Bandika (Paste) namba 0613601119 (MERKISEDECK).',
    instructionsEn: 'Select Send Money > Paste phone number 0613601119 (MERKISEDECK).',
  },
];

export function buildAndroidAppIntentUrl(channel: PaymentChannel): string {
  const fallback = encodeURIComponent(channel.playStoreUrl);
  return `intent://#Intent;package=${channel.androidPackage};action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;S.browser_fallback_url=${fallback};end`;
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

export function formatPaymentAccountsForSms(): string {
  return (
    `Malipo (${PAYMENT_ACCOUNT_NAME}): ` +
    `NMB 30310076487 (*150*66#), ` +
    `EQUITY 3017111380158 (*150*07#), ` +
    `CRDB 0152891261800 (*150*03#), ` +
    `M-Pesa 0747401119 (*150*00#), ` +
    `HaloPesa 0613601119 (*150*88#).`
  );
}
