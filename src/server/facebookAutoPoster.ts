import type { AnimalSpinRound, FacebookPostLog, SpinGroup } from '../communityAndSpinTypes.ts';
import {
  getActiveProductsForPromo,
  getSpinFacebookSecretCredentials,
  getSpinSettings,
  recordBusinessPromoPosted,
  recordFacebookPostLog,
} from '../db/sqliteStore.ts';
import { formatTzs } from '../utils/formatters.ts';

export function normalizeFacebookPageId(raw: string): string {
  let clean = raw.trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean) || clean.toLowerCase().includes('facebook.com')) {
    try {
      const normalizedUrl = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
      const u = new URL(normalizedUrl);
      const idParam = u.searchParams.get('id');
      if (idParam && /^\d{5,32}$/.test(idParam.trim())) {
        return idParam.trim();
      }
      const parts = u.pathname
        .split('/')
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0 && parts[0].toLowerCase() !== 'profile.php') {
        clean = parts[parts.length - 1];
      }
    } catch {
      // Fall through to raw regex check
    }
  }
  return clean.replace(/^@+/, '').slice(0, 64);
}

function isValidFacebookPageId(pageId: string): boolean {
  return /^[a-zA-Z0-9._-]{2,64}$/.test(pageId);
}

export async function verifyFacebookPageConnection(override?: {
  pageId?: string;
  pageToken?: string;
}): Promise<{
  ok: boolean;
  pageId: string;
  pageName?: string;
  category?: string;
  followersCount?: number;
  errorMessage?: string;
}> {
  const saved = getSpinFacebookSecretCredentials();
  const pageId = normalizeFacebookPageId(override?.pageId || saved.pageId || '');
  const pageToken = (override?.pageToken || saved.pageToken || '').trim();

  if (!pageId || !pageToken) {
    return {
      ok: false,
      pageId,
      errorMessage:
        'Weka Facebook Page ID na Page Access Token kwanza kabla ya kukagua.',
    };
  }
  if (!isValidFacebookPageId(pageId)) {
    return {
      ok: false,
      pageId,
      errorMessage: 'Muundo wa Facebook Page ID si sahihi.',
    };
  }

  try {
    const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}?fields=id,name,category,followers_count&access_token=${encodeURIComponent(pageToken)}`;
    const response = await fetch(endpoint, {
      method: 'GET',
      signal: AbortSignal.timeout(10_000),
    });
    const rawText = await response.text();
    let parsed: {
      id?: string;
      name?: string;
      category?: string;
      followers_count?: number;
      error?: { message?: string };
    } = {};
    try {
      parsed = JSON.parse(rawText) as typeof parsed;
    } catch {
      parsed = {};
    }

    if (!response.ok || !parsed.id) {
      return {
        ok: false,
        pageId,
        errorMessage:
          parsed.error?.message || `Meta Graph API HTTP ${response.status}`,
      };
    }

    return {
      ok: true,
      pageId: parsed.id,
      pageName: parsed.name || parsed.id,
      category: parsed.category,
      followersCount:
        typeof parsed.followers_count === 'number'
          ? parsed.followers_count
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      pageId,
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Hitilafu ya mtandao kuwasiliana na Meta Graph API.',
    };
  }
}

export async function publishFacebookPagePost(params: {
  triggerType: FacebookPostLog['triggerType'];
  message: string;
  forceEvenIfAutoDisabled?: boolean;
}): Promise<FacebookPostLog> {
  const saved = getSpinFacebookSecretCredentials();
  const pageId = normalizeFacebookPageId(saved.pageId);
  const { autoPostEnabled, pageToken } = saved;
  const message = params.message.trim();

  if (!params.forceEvenIfAutoDisabled && !autoPostEnabled) {
    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      status: 'SKIPPED_NOT_CONFIGURED',
      errorMessage: 'Auto-post ya Facebook imezimwa kwenye mipangilio.',
    });
  }

  if (!pageId || !pageToken) {
    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      status: 'SKIPPED_NOT_CONFIGURED',
      errorMessage:
        'Facebook Page ID au Page Access Token haijawekwa bado (ongeza kwenye Mipangilio au .env).',
    });
  }

  if (!isValidFacebookPageId(pageId)) {
    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      status: 'FAILED',
      errorMessage: 'Muundo wa Facebook Page ID si sahihi.',
    });
  }

  try {
    const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`;
    const body = new URLSearchParams({
      message,
      access_token: pageToken,
    });

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });

    const rawText = await response.text();
    let parsed: { id?: string; error?: { message?: string } } = {};
    try {
      parsed = JSON.parse(rawText) as { id?: string; error?: { message?: string } };
    } catch {
      parsed = {};
    }

    if (!response.ok || !parsed.id) {
      return recordFacebookPostLog({
        triggerType: params.triggerType,
        message,
        status: 'FAILED',
        errorMessage:
          parsed.error?.message || `Meta Graph API HTTP ${response.status}`,
      });
    }

    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      externalPostId: parsed.id,
      status: 'POSTED',
    });
  } catch (err) {
    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      status: 'FAILED',
      errorMessage: err instanceof Error ? err.message : 'Network error calling Facebook Graph API',
    });
  }
}

export async function announceSpinWinnerToFacebook(
  group: SpinGroup
): Promise<FacebookPostLog | null> {
  const { autoPostEnabled } = getSpinFacebookSecretCredentials();
  if (!autoPostEnabled) return null;
  if (!group.winnerName) return null;

  const message =
    `🎉 HONGERA MSHINDI WA AVALON SPIN (${group.groupLabel})!\n\n` +
    `🏆 Mshindi: ${group.winnerName}\n` +
    `🪙 Token: ${formatTzs(group.tokenAmountTzs)} (Wachezaji 5)\n` +
    `💰 Zawadi Iliyotoka: ${formatTzs(group.payoutTzs)}\n\n` +
    `Karibu AVALON Tech Tanzania ujaribu bahati yako sasa!`;

  return publishFacebookPagePost({
    triggerType: 'SPIN_WINNER',
    message,
  });
}

export async function announceAnimalWinnerToFacebook(
  round: AnimalSpinRound
): Promise<FacebookPostLog | null> {
  const { autoPostEnabled } = getSpinFacebookSecretCredentials();
  if (!autoPostEnabled) return null;
  if (!round.winningAnimalName) return null;

  const winners = round.bets.filter((b) => b.isWinner);
  const winnersLine =
    winners.length > 0
      ? `🏅 Washindi (${winners.length}): ${winners.map((w) => w.customerName).join(', ')} wamegawana ${formatTzs(round.distributablePoolTzs)}`
      : `🦁 Mzunguko huu umeisha! Awamu mpya iko wazi sasa.`;

  const message =
    `🐾 MATOKEO YA AVALON SPIN YA WANYAMA (${round.roundLabel})!\n\n` +
    `🎯 Mshale umesimama kwa: ${round.winningAnimalName.toUpperCase()}\n` +
    `💼 Jumla ya Dimbwi: ${formatTzs(round.totalPoolTzs)}\n` +
    `${winnersLine}\n\n` +
    `Chagua mnyama wako wa bahati kwenye ukurasa wetu wa AVALON!`;

  return publishFacebookPagePost({
    triggerType: 'ANIMAL_WINNER',
    message,
  });
}

export type BusinessPromoTheme = 'PRODUCTS' | 'MONEY' | 'HOTSPOT' | 'PROMO';

export function resolveNextBusinessPromoTheme(lastTheme?: string | null): BusinessPromoTheme {
  const norm = (lastTheme || '').trim().toUpperCase();
  if (norm === 'PRODUCTS') return 'MONEY';
  if (norm === 'MONEY') return 'HOTSPOT';
  if (norm === 'HOTSPOT') return 'PROMO';
  return 'PRODUCTS';
}

export function generateBusinessPromoText(themeChoice?: string): {
  theme: BusinessPromoTheme;
  message: string;
  themeLabel: string;
} {
  const settings = getSpinSettings();
  const phone =
    (settings.facebookBusinessPromoPhone || '').trim() ||
    settings.lipaNambaNumber ||
    '0613601119';
  const location =
    (settings.facebookBusinessPromoLocation || '').trim() ||
    'AVALON Business Center';
  const email =
    (settings.facebookBusinessPromoEmail || '').trim() ||
    'avalonpossystem@gmail.com';
  const publicUrl =
    (settings.facebookBusinessPromoPublicUrl || '').trim() ||
    'https://avalon-tz.duckdns.org/hub';

  const choiceUpper = (themeChoice || '').trim().toUpperCase();
  const theme: BusinessPromoTheme =
    choiceUpper === 'PRODUCTS' ||
    choiceUpper === 'MONEY' ||
    choiceUpper === 'HOTSPOT' ||
    choiceUpper === 'PROMO'
      ? choiceUpper
      : resolveNextBusinessPromoTheme(settings.lastBusinessPromoTheme);

  if (theme === 'PRODUCTS') {
    const products = getActiveProductsForPromo(5);
    const productItemsText =
      products.length > 0
        ? products
            .map(
              (p) =>
                `• ${p.name}${p.sellingPriceTzs > 0 ? ` — ${formatTzs(p.sellingPriceTzs)}` : ''}`
            )
            .join('\n')
        : '• Vifaa vya Simu na Kompyuta (Accessories & Cables)\n' +
          '• Vifaa vya Ofisi na Stationery (Printing & Office Supplies)\n' +
          '• Bidhaa za Kila Siku zenye ubora wa hali ya juu';

    const message =
      `🛍️ KARIBU AVALON BUSINESS — BIDHAA BORA NA BEI NAFUU!\n\n` +
      `Tunakuletea bidhaa na vifaa bora vyenye ubora wa hali ya juu kwa mahitaji yako:\n\n` +
      `${productItemsText}\n\n` +
      `✨ Huduma ya haraka, risiti halali na ukarimu wa hali ya juu!\n\n` +
      `🌐 Fungua Hub Yetu Kuona Huduma Zote (Spin, Wi-Fi, Pesa & Maoni):\n` +
      `${publicUrl}\n\n` +
      `📧 Email: ${email}\n` +
      `📞 Piga / WhatsApp: ${phone}\n` +
      `📍 Tufikie: ${location}\n` +
      `Karibu tukuhudumie leo!`;

    return {
      theme,
      message,
      themeLabel: 'Bidhaa na Vifaa vya Dukani (Retail & Products)',
    };
  }

  if (theme === 'MONEY') {
    const message =
      `💼 HUDUMA ZA FEDHA NA MAWAKALA WA UHAKIKA — AVALON!\n\n` +
      `Fanya miamala yako kwa urahisi, usalama na bila foleni:\n` +
      `✅ M-Pesa | Mixx by Yas (Tigo Pesa) | Airtel Money | Halopesa\n` +
      `✅ Benki: CRDB Wakala & NMB Wakala (Kuweka na Kutoa)\n` +
      `✅ Malipo ya Bili: LUKU ya Umeme, Maji & GePG ya Serikali\n` +
      `✅ Vifurushi vya TV: DStv, Azam TV, Startimes\n\n` +
      `Float ipo ya kutosha muda wote! Karibu upate huduma ya kiwango.\n\n` +
      `🌐 Kituo Kikuu cha Huduma Mtandaoni (Hub & Community):\n` +
      `${publicUrl}\n\n` +
      `📧 Email: ${email}\n` +
      `📞 Mawasiliano: ${phone}\n` +
      `📍 Mahali: ${location}`;

    return {
      theme,
      message,
      themeLabel: 'Huduma za Fedha na Mawakala (Mobile Money & Banking)',
    };
  }

  if (theme === 'HOTSPOT') {
    const message =
      `📶 UNGANISHA INTANETI YA KASI KUBWA — AVALON HOTSPOT!\n\n` +
      `Kazi zako, masomo, video na mitandao ya kijamii sasa vinakwenda kwa kasi bila kukwama:\n` +
      `🚀 Kasi ya juu ya uhakika (High Speed Internet)\n` +
      `⚡ Vifurushi vya nafuu: Saa 1, Siku Nzima, Wiki au Mwezi\n` +
      `📲 Omba Vocha na uunganishwe papo hapo kupitia Hub yetu!\n\n` +
      `🌐 Ingia hapa kuona kifurushi chako na kuomba vocha:\n` +
      `${publicUrl}\n\n` +
      `📧 Email: ${email}\n` +
      `📞 Ulizia Vocha: ${phone}\n` +
      `📍 Eneo la Hotspot: ${location}`;

    return {
      theme,
      message,
      themeLabel: 'Wi-Fi Hotspot ya Kasi Kubwa (High-Speed Internet)',
    };
  }

  // PROMO theme
  const message =
    `🎁 NUNUA BIDHAA AU FANYA MUAMALA UJISHINDIE ZAWADI — AVALON SPIN & COMMUNITY!\n\n` +
    `Wateja wote wanaofanya manunuzi au miamala katika kituo chetu wanapata fursa maalum:\n` +
    `🪙 Token za BURE za mchezo wa AVALON SPIN (Watu 5 & Wanyama 20)\n` +
    `🏆 Zawadi za papo hapo za fedha taslimu na bonasi\n` +
    `💬 Ukumbi wa Wateja (Community Chat) kushiriki maoni na kuona washindi wetu live!\n\n` +
    `🌐 Cheza na ujionee kila kitu moja kwa moja kwenye Hub yetu:\n` +
    `${publicUrl}\n\n` +
    `📧 Email: ${email}\n` +
    `📞 Mawasiliano: ${phone}\n` +
    `📍 Mahali: ${location}`;

  return {
    theme,
    message,
    themeLabel: 'Zawadi na Promosheni za Wateja (Perks & Spin Rewards)',
  };
}

export async function publishBusinessPromoToFacebook(params?: {
  theme?: string;
  customMessage?: string;
  forceEvenIfAutoDisabled?: boolean;
}): Promise<{
  log: FacebookPostLog;
  theme: BusinessPromoTheme;
  themeLabel: string;
}> {
  const generated = generateBusinessPromoText(params?.theme);
  const message = (params?.customMessage || '').trim() || generated.message;

  const log = await publishFacebookPagePost({
    triggerType: 'BUSINESS_PROMO',
    message,
    forceEvenIfAutoDisabled: params?.forceEvenIfAutoDisabled,
  });

  if (log.status === 'POSTED') {
    recordBusinessPromoPosted({
      theme: generated.theme,
      postedAtIso: log.createdAt,
    });
  }

  return {
    log,
    theme: generated.theme,
    themeLabel: generated.themeLabel,
  };
}

export async function checkAndTriggerScheduledBusinessPromo(): Promise<{
  triggered: boolean;
  reason?: string;
  log?: FacebookPostLog;
}> {
  const settings = getSpinSettings();
  const creds = getSpinFacebookSecretCredentials();

  if (!creds.autoPostEnabled) {
    return { triggered: false, reason: 'Facebook auto-post is disabled.' };
  }
  if (!settings.facebookBusinessPromoEnabled) {
    return { triggered: false, reason: 'Business auto-promo is disabled in settings.' };
  }
  if (!creds.pageId || !creds.pageToken) {
    return { triggered: false, reason: 'Missing Facebook Page ID or Token.' };
  }

  const intervalDays = settings.facebookBusinessPromoIntervalDays || 3;
  const intervalMs = Math.max(1, intervalDays) * 24 * 60 * 60 * 1000;

  if (settings.lastBusinessPromoPostedAt) {
    const lastTime = new Date(settings.lastBusinessPromoPostedAt).getTime();
    if (Number.isFinite(lastTime)) {
      const elapsedMs = Date.now() - lastTime;
      if (elapsedMs < intervalMs) {
        const remainingHours = Math.round((intervalMs - elapsedMs) / (60 * 60 * 1000));
        return {
          triggered: false,
          reason: `Not due yet. Next scheduled post in approx ${remainingHours} hour(s).`,
        };
      }
    }
  }

  const result = await publishBusinessPromoToFacebook({ theme: 'AUTO' });
  return {
    triggered: result.log.status === 'POSTED',
    reason: result.log.errorMessage || undefined,
    log: result.log,
  };
}

let businessPromoWorkerTimer: ReturnType<typeof setInterval> | null = null;

export function startFacebookBusinessPromoWorker(): void {
  if (businessPromoWorkerTimer) return;

  // Run initial check 15 seconds after boot to catch any past-due post
  const initialTimeout = setTimeout(() => {
    void checkAndTriggerScheduledBusinessPromo().catch((err) => {
      console.warn('Initial Facebook business promo check warning:', err);
    });
  }, 15_000);
  if (typeof initialTimeout.unref === 'function') initialTimeout.unref();

  // Periodic recurring check every 15 minutes
  businessPromoWorkerTimer = setInterval(() => {
    void checkAndTriggerScheduledBusinessPromo().catch((err) => {
      console.warn('Recurring Facebook business promo check warning:', err);
    });
  }, 15 * 60 * 1000);

  if (typeof businessPromoWorkerTimer.unref === 'function') {
    businessPromoWorkerTimer.unref();
  }
}

export function stopFacebookBusinessPromoWorker(): void {
  if (businessPromoWorkerTimer) {
    clearInterval(businessPromoWorkerTimer);
    businessPromoWorkerTimer = null;
  }
}

