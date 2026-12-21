import fs from 'node:fs';
import path from 'node:path';
import type { AnimalSpinRound, FacebookPostLog, SpinGroup } from '../communityAndSpinTypes.ts';
import {
  getActiveProductsForPromo,
  getSpinFacebookSecretCredentials,
  getSpinSettings,
  recordBusinessPromoPosted,
  recordFacebookPostLog,
} from '../db/sqliteStore.ts';
import { formatTzs } from '../utils/formatters.ts';

export type PromoMediaMode = 'ANIMATION' | 'IMAGE' | 'TEXT';

export type BusinessPromoTheme =
  | 'HOW_IT_WORKS'
  | 'PRODUCTS'
  | 'GAMES'
  | 'MONEY'
  | 'HOTSPOT'
  | 'PROMO';

interface PromoMediaAsset {
  fileBase: string;
  imageUrl: string;
  videoUrl: string;
  imagePath: string;
  videoPath: string;
  title: string;
}

const PROMO_MEDIA_DIR = path.resolve(process.cwd(), 'public', 'promo-media');

function buildMediaAsset(fileBase: string, title: string): PromoMediaAsset {
  return {
    fileBase,
    title,
    imageUrl: `/promo-media/${fileBase}.jpg`,
    videoUrl: `/promo-media/${fileBase}.mp4`,
    imagePath: path.join(PROMO_MEDIA_DIR, `${fileBase}.jpg`),
    videoPath: path.join(PROMO_MEDIA_DIR, `${fileBase}.mp4`),
  };
}

export const PROMO_MEDIA_CATALOG: Record<BusinessPromoTheme, PromoMediaAsset> = {
  HOW_IT_WORKS: buildMediaAsset('how_it_works', 'Jinsi AVALON Inavyofanya Kazi'),
  PRODUCTS: buildMediaAsset('products', 'Duka la Mtandaoni — Jihudumie'),
  GAMES: buildMediaAsset('games', 'Michezo ya AVALON Spin & Zawadi'),
  PROMO: buildMediaAsset('games', 'Michezo ya AVALON Spin & Zawadi'),
  MONEY: buildMediaAsset('money', 'Huduma za Fedha & Mawakala'),
  HOTSPOT: buildMediaAsset('hotspot', 'AVALON Wi-Fi Hotspot Kasi Kubwa'),
};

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

async function postFacebookVideoBinary(params: {
  pageId: string;
  pageToken: string;
  message: string;
  videoPath: string;
  title?: string;
}): Promise<{ ok: boolean; postId?: string; errorMessage?: string }> {
  if (!fs.existsSync(params.videoPath)) {
    return { ok: false, errorMessage: 'Faili la video ya animation halikupatikana.' };
  }
  const buffer = fs.readFileSync(params.videoPath);
  const blob = new Blob([buffer], { type: 'video/mp4' });
  const form = new FormData();
  form.append('description', params.message);
  if (params.title) form.append('title', params.title);
  form.append('access_token', params.pageToken);
  form.append('source', blob, path.basename(params.videoPath));

  const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(params.pageId)}/videos`;
  const response = await fetch(endpoint, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(45_000),
  });
  const rawText = await response.text();
  let parsed: { id?: string; error?: { message?: string } } = {};
  try {
    parsed = JSON.parse(rawText) as typeof parsed;
  } catch {
    parsed = {};
  }
  if (!response.ok || !parsed.id) {
    return {
      ok: false,
      errorMessage: parsed.error?.message || `Meta Graph API Video HTTP ${response.status}`,
    };
  }
  return { ok: true, postId: parsed.id };
}

async function postFacebookPhotoBinary(params: {
  pageId: string;
  pageToken: string;
  message: string;
  imagePath: string;
}): Promise<{ ok: boolean; postId?: string; errorMessage?: string }> {
  if (!fs.existsSync(params.imagePath)) {
    return { ok: false, errorMessage: 'Faili la picha ya cartoon halikupatikana.' };
  }
  const buffer = fs.readFileSync(params.imagePath);
  const blob = new Blob([buffer], { type: 'image/jpeg' });
  const form = new FormData();
  form.append('caption', params.message);
  form.append('access_token', params.pageToken);
  form.append('source', blob, path.basename(params.imagePath));

  const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(params.pageId)}/photos`;
  const response = await fetch(endpoint, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(25_000),
  });
  const rawText = await response.text();
  let parsed: { id?: string; post_id?: string; error?: { message?: string } } = {};
  try {
    parsed = JSON.parse(rawText) as typeof parsed;
  } catch {
    parsed = {};
  }
  const resolvedId = parsed.post_id || parsed.id;
  if (!response.ok || !resolvedId) {
    return {
      ok: false,
      errorMessage: parsed.error?.message || `Meta Graph API Photo HTTP ${response.status}`,
    };
  }
  return { ok: true, postId: resolvedId };
}

export async function publishFacebookPagePost(params: {
  triggerType: FacebookPostLog['triggerType'];
  message: string;
  forceEvenIfAutoDisabled?: boolean;
  mediaMode?: PromoMediaMode;
  imagePath?: string;
  videoPath?: string;
  mediaTitle?: string;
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

  const desiredMode: PromoMediaMode = params.mediaMode || 'TEXT';

  try {
    // 1. Try animated MP4 video upload first if requested
    if (desiredMode === 'ANIMATION' && params.videoPath && fs.existsSync(params.videoPath)) {
      const videoRes = await postFacebookVideoBinary({
        pageId,
        pageToken,
        message,
        videoPath: params.videoPath,
        title: params.mediaTitle,
      });
      if (videoRes.ok && videoRes.postId) {
        return recordFacebookPostLog({
          triggerType: params.triggerType,
          message,
          externalPostId: videoRes.postId,
          status: 'POSTED',
        });
      }
      // Graceful fallback to cartoon JPG photo if video upload fails
      if (params.imagePath && fs.existsSync(params.imagePath)) {
        const photoFallback = await postFacebookPhotoBinary({
          pageId,
          pageToken,
          message,
          imagePath: params.imagePath,
        });
        if (photoFallback.ok && photoFallback.postId) {
          return recordFacebookPostLog({
            triggerType: params.triggerType,
            message,
            externalPostId: photoFallback.postId,
            status: 'POSTED',
          });
        }
      }
    }

    // 2. Try cartoon JPG photo upload if requested
    if (desiredMode === 'IMAGE' && params.imagePath && fs.existsSync(params.imagePath)) {
      const photoRes = await postFacebookPhotoBinary({
        pageId,
        pageToken,
        message,
        imagePath: params.imagePath,
      });
      if (photoRes.ok && photoRes.postId) {
        return recordFacebookPostLog({
          triggerType: params.triggerType,
          message,
          externalPostId: photoRes.postId,
          status: 'POSTED',
        });
      }
    }

    // 3. Fallback (or TEXT mode): standard Facebook /feed post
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

  const settings = getSpinSettings();
  const publicUrl =
    (settings.facebookBusinessPromoPublicUrl || '').trim() ||
    'https://avalon-tz.duckdns.org/hub';

  const message =
    `🎉 HONGERA MSHINDI WA AVALON SPIN (${group.groupLabel})!\n\n` +
    `🏆 Mshindi: ${group.winnerName}\n` +
    `🪙 Token: ${formatTzs(group.tokenAmountTzs)} (Wachezaji 5)\n` +
    `💰 Zawadi Iliyotoka: ${formatTzs(group.payoutTzs)}\n\n` +
    `🎮 Cheza na ujaribu bahati yako sasa hapa:\n${publicUrl}`;

  const gamesMedia = PROMO_MEDIA_CATALOG.GAMES;
  return publishFacebookPagePost({
    triggerType: 'SPIN_WINNER',
    message,
    mediaMode: fs.existsSync(gamesMedia.imagePath) ? 'IMAGE' : 'TEXT',
    imagePath: gamesMedia.imagePath,
  });
}

export async function announceAnimalWinnerToFacebook(
  round: AnimalSpinRound
): Promise<FacebookPostLog | null> {
  const { autoPostEnabled } = getSpinFacebookSecretCredentials();
  if (!autoPostEnabled) return null;
  if (!round.winningAnimalName) return null;

  const settings = getSpinSettings();
  const publicUrl =
    (settings.facebookBusinessPromoPublicUrl || '').trim() ||
    'https://avalon-tz.duckdns.org/hub';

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
    `🎮 Chagua mnyama wako wa bahati sasa hapa:\n${publicUrl}`;

  const gamesMedia = PROMO_MEDIA_CATALOG.GAMES;
  return publishFacebookPagePost({
    triggerType: 'ANIMAL_WINNER',
    message,
    mediaMode: fs.existsSync(gamesMedia.imagePath) ? 'IMAGE' : 'TEXT',
    imagePath: gamesMedia.imagePath,
  });
}

export function resolveNextBusinessPromoTheme(lastTheme?: string | null): BusinessPromoTheme {
  const norm = (lastTheme || '').trim().toUpperCase();
  if (norm === 'HOW_IT_WORKS') return 'PRODUCTS';
  if (norm === 'PRODUCTS') return 'GAMES';
  if (norm === 'GAMES' || norm === 'PROMO') return 'MONEY';
  if (norm === 'MONEY') return 'HOTSPOT';
  return 'HOW_IT_WORKS';
}

export function generateBusinessPromoText(themeChoice?: string): {
  theme: BusinessPromoTheme;
  message: string;
  themeLabel: string;
  imageUrl: string;
  videoUrl: string;
  mediaTitle: string;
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
    choiceUpper === 'HOW_IT_WORKS' ||
    choiceUpper === 'PRODUCTS' ||
    choiceUpper === 'GAMES' ||
    choiceUpper === 'MONEY' ||
    choiceUpper === 'HOTSPOT' ||
    choiceUpper === 'PROMO'
      ? choiceUpper
      : resolveNextBusinessPromoTheme(settings.lastBusinessPromoTheme);

  const media = PROMO_MEDIA_CATALOG[theme];

  if (theme === 'HOW_IT_WORKS') {
    const message =
      `🚀 JINSI MFUMO WA AVALON UNAVYOFANYA KAZI — JIHUDUMIE KWA SIMU YAKO!\n\n` +
      `Huna haja ya kupanga foleni! Sasa mteja anaweza kujihudumia mwenyewe hatua kwa hatua:\n\n` +
      `1️⃣ Fungua link ya mfumo na bonyeza "Agiza Bidhaa"\n` +
      `2️⃣ Chagua Duka au Store unayotaka\n` +
      `3️⃣ Chagua bidhaa kwenye vibox au bonyeza "Dose / Idadi" (kwa idadi au kiasi cha pesa TZS)\n` +
      `4️⃣ Weka oda (Lete Delivery au Chukua Dukani — Free Delivery ndani ya KM 3!)\n` +
      `5️⃣ Lipia kwa urahisi kupitia NMB, CRDB, Equity, M-Pesa au HaloPesa (jina: MERKISEDECK)\n` +
      `6️⃣ Pokea SMS ya uthibitisho mara oda ikipokelewa na kukamilika!\n\n` +
      `🌐 Fungua Mfumo Sasa (Duka, Michezo, Wi-Fi & Huduma Zote):\n${publicUrl}\n\n` +
      `📞 Simu / WhatsApp: ${phone}\n` +
      `📧 Email: ${email}\n` +
      `📍 ${location}`;

    return {
      theme,
      message,
      themeLabel: 'Jinsi Mfumo Unavyofanya Kazi (Self-Service Guide)',
      imageUrl: media.imageUrl,
      videoUrl: media.videoUrl,
      mediaTitle: media.title,
    };
  }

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
        : '• Bidhaa za Kila Siku, Vifaa vya Simu na Kompyuta\n' +
          '• Vifaa vya Ofisi na Stationery zenye ubora wa juu\n' +
          '• Huduma ya kuhesabu Dose / Idadi kwa bei ya papo hapo';

    const message =
      `🛍️ DUKA LA MTANDAONI LA AVALON — CHAGUA MWENYEWE & AGIZA SASA!\n\n` +
      `Sasa unaweza kuona bidhaa zote kwenye vibox kama mhudumu wa duka, ukachagua idadi au dose ya pesa yako na kuweka oda papo hapo:\n\n` +
      `${productItemsText}\n\n` +
      `🛵 OFFER: Free Delivery kwa wateja waliopo ndani ya KM 3!\n` +
      `📲 Unapokea SMS moja kwa moja oda yako ikikubaliwa na ikishakamilika.\n\n` +
      `🌐 Fungua Duka & Agiza Sasa:\n${publicUrl}\n\n` +
      `📞 Piga / WhatsApp: ${phone}\n` +
      `📧 Email: ${email}\n` +
      `📍 Tufikie: ${location}`;

    return {
      theme,
      message,
      themeLabel: 'Duka la Mtandaoni & Bidhaa (Self-Service Store)',
      imageUrl: media.imageUrl,
      videoUrl: media.videoUrl,
      mediaTitle: media.title,
    };
  }

  if (theme === 'GAMES' || theme === 'PROMO') {
    const message =
      `🎮 MICHEZO YA AVALON SPIN & ZAWADI ZA PAPO HAPO!\n\n` +
      `Njoo ufurahie michezo ya kijamii yenye uwazi na zawadi za kila siku:\n` +
      `🎡 Spin ya Watu 5 — kikundi kikijaa mshindi anazungushwa live!\n` +
      `🦁 Spin ya Wanyama 20 — chagua mnyama wako wa bahati ushinde dimbwi!\n` +
      `🪙 Kila manunuzi ya bidhaa au vocha ya Wi-Fi yanakupa nafasi ya kupata TOKEN ZA BURE!\n` +
      `💬 Ukumbi wa Wateja (Community Chat) — ona washindi live na shiriki maoni yako!\n\n` +
      `🌐 Ingia Ucheze & Ujionee Sasa:\n${publicUrl}\n\n` +
      `📞 Mawasiliano: ${phone}\n` +
      `📧 Email: ${email}\n` +
      `📍 ${location}`;

    return {
      theme,
      message,
      themeLabel: 'Michezo ya Spin & Zawadi za Wateja (Games & Rewards)',
      imageUrl: media.imageUrl,
      videoUrl: media.videoUrl,
      mediaTitle: media.title,
    };
  }

  if (theme === 'MONEY') {
    const message =
      `💼 HUDUMA ZA FEDHA, BENKI & BILI — AVALON!\n\n` +
      `Fanya miamala yako kwa urahisi, usalama na bila foleni:\n` +
      `✅ M-Pesa (0747401119) & HaloPesa (0613601119)\n` +
      `✅ Benki: NMB (30310076487) • CRDB (0152891261800) • Equity (3017111380158)\n` +
      `✅ Jina la Akaunti Zote: MERKISEDECK\n` +
      `✅ Malipo ya Bili: LUKU, Maji, GePG, DStv, Azam TV & Startimes\n\n` +
      `🌐 Kituo Kikuu cha Huduma Mtandaoni:\n${publicUrl}\n\n` +
      `📞 Mawasiliano: ${phone}\n` +
      `📧 Email: ${email}\n` +
      `📍 Mahali: ${location}`;

    return {
      theme,
      message,
      themeLabel: 'Huduma za Fedha na Mawakala (Mobile Money & Banking)',
      imageUrl: media.imageUrl,
      videoUrl: media.videoUrl,
      mediaTitle: media.title,
    };
  }

  // HOTSPOT theme
  const message =
    `📶 AVALON WI-FI HOTSPOT — INTANETI YA KASI KUBWA BILA KUKWAMA!\n\n` +
    `Kazi zako, masomo, video na mitandao ya kijamii sasa vinakwenda kwa kasi ya ajabu:\n` +
    `🚀 Kasi ya juu ya uhakika (High-Speed Internet)\n` +
    `⚡ Vifurushi nafuu: Saa 1, Siku Nzima, Wiki au Mwezi\n` +
    `🎁 Pata nafasi ya kucheza AVALON SPIN unapochukua vocha!\n` +
    `📲 Omba vocha yako mtandaoni na uunganishwe papo hapo!\n\n` +
    `🌐 Ingia Hapa Kuona Vifurushi & Kuomba Vocha:\n${publicUrl}\n\n` +
    `📞 Ulizia Vocha: ${phone}\n` +
    `📧 Email: ${email}\n` +
    `📍 Eneo la Hotspot: ${location}`;

  return {
    theme,
    message,
    themeLabel: 'Wi-Fi Hotspot ya Kasi Kubwa (High-Speed Internet)',
    imageUrl: media.imageUrl,
    videoUrl: media.videoUrl,
    mediaTitle: media.title,
  };
}

export async function publishBusinessPromoToFacebook(params?: {
  theme?: string;
  customMessage?: string;
  mediaMode?: PromoMediaMode;
  forceEvenIfAutoDisabled?: boolean;
}): Promise<{
  log: FacebookPostLog;
  theme: BusinessPromoTheme;
  themeLabel: string;
  mediaMode: PromoMediaMode;
  imageUrl: string;
  videoUrl: string;
}> {
  const settings = getSpinSettings();
  const generated = generateBusinessPromoText(params?.theme);
  const message = (params?.customMessage || '').trim() || generated.message;
  const mediaMode: PromoMediaMode =
    params?.mediaMode || settings.facebookBusinessPromoMediaMode || 'ANIMATION';
  const mediaAsset = PROMO_MEDIA_CATALOG[generated.theme];

  const log = await publishFacebookPagePost({
    triggerType: 'BUSINESS_PROMO',
    message,
    mediaMode,
    imagePath: mediaAsset.imagePath,
    videoPath: mediaAsset.videoPath,
    mediaTitle: mediaAsset.title,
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
    mediaMode,
    imageUrl: generated.imageUrl,
    videoUrl: generated.videoUrl,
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

  // Default to 1 post every day
  const intervalDays = Math.max(1, settings.facebookBusinessPromoIntervalDays || 1);
  const intervalMs = intervalDays * 24 * 60 * 60 * 1000;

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

  // Run initial check 15 seconds after boot to catch any past-due daily post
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
