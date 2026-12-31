import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { resolveDbPath } from '../db/sqliteStore.ts';

const MAX_UPLOAD_BYTES = 350 * 1024; // 350 KB max stored per product photo
const MAX_REMOTE_DOWNLOAD_BYTES = 1.5 * 1024 * 1024; // 1.5 MB raw fetch cap before compression

export function resolveProductMediaDir(): string {
  const dir = path.join(path.dirname(resolveDbPath()), 'product-media');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function makeSafeSlug(raw: string): string {
  const slug = String(raw || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || 'item';
}

export function saveProductPhotoDataUrl(
  dataUrl: string,
  hintName?: string
): { imageUrl: string; byteLength: number } {
  const raw = String(dataUrl || '').trim();
  const match = raw.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new Error('Picha lazima iwe JPEG, PNG, au WebP.');
  }
  const extRaw = match[1].toLowerCase();
  const ext = extRaw === 'jpeg' ? 'jpg' : extRaw;
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length < 32) {
    throw new Error('Faili la picha haliko kamili.');
  }
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new Error(
      `Picha ni kubwa mno (${Math.round(buf.length / 1024)} KB). Ukubwa wa mwisho unaoruhusiwa ni 350 KB.`
    );
  }

  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const slug = makeSafeSlug(hintName || 'product');
  const fileName = `${slug}-${hash}.${ext}`;
  const dir = resolveProductMediaDir();
  const fullPath = path.join(dir, fileName);
  if (!fs.existsSync(fullPath)) {
    fs.writeFileSync(fullPath, buf);
  }
  return {
    imageUrl: `/product-media/${fileName}`,
    byteLength: buf.length,
  };
}

export function sanitizeProductImageUrl(raw: unknown, hintName?: string): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return '';
  if (val.startsWith('/product-media/')) {
    const base = path.basename(val);
    if (/^[a-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(base)) {
      return `/product-media/${base}`;
    }
    return '';
  }
  if (/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(val)) {
    return saveProductPhotoDataUrl(val, hintName).imageUrl;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 600);
    }
  } catch {
    // Reject invalid URLs
  }
  return '';
}

function isDisallowedRemoteHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  const ipVer = net.isIP(host);
  if (ipVer === 4) {
    const parts = host.split('.').map(Number);
    if (
      parts[0] === 10 ||
      parts[0] === 127 ||
      parts[0] === 0 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)
    ) {
      return true;
    }
  } else if (ipVer === 6) {
    if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
  }
  return false;
}

export async function fetchRemoteProductPhotoAsDataUrl(rawUrl: string): Promise<{
  dataUrl: string;
  mimeType: string;
  byteLength: number;
}> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Kiungo cha picha si sahihi.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Viungo vya HTTPS pekee ndivyo vinaruhusiwa kuleta picha.');
  }
  if (isDisallowedRemoteHost(parsed.hostname)) {
    throw new Error('Chanzo cha picha hakiruhusiwi.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(parsed.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AvalonProductCatalog/1.0 (+https://avalon-tz.duckdns.org)',
        Accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
      },
      redirect: 'follow',
    });
    if (!resp.ok) {
      throw new Error(`Imeshindwa kupakua picha (${resp.status}).`);
    }
    const contentType = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(contentType)) {
      throw new Error('Faili lililopatikana si picha halali (JPEG/PNG/WebP).');
    }
    const lenHeader = Number(resp.headers.get('content-length') || 0);
    if (lenHeader > MAX_REMOTE_DOWNLOAD_BYTES) {
      throw new Error('Picha hiyo ya mtandaoni ni kubwa mno (> 1.5 MB).');
    }
    const arrayBuf = await resp.arrayBuffer();
    if (arrayBuf.byteLength > MAX_REMOTE_DOWNLOAD_BYTES) {
      throw new Error('Picha hiyo ya mtandaoni ni kubwa mno (> 1.5 MB).');
    }
    const buf = Buffer.from(arrayBuf);
    const normalizedMime = contentType === 'image/jpg' ? 'image/jpeg' : contentType;
    return {
      dataUrl: `data:${normalizedMime};base64,${buf.toString('base64')}`,
      mimeType: normalizedMime,
      byteLength: buf.length,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface ProductPhotoCandidate {
  thumbUrl: string;
  title: string;
  source: string;
}

async function generateSearchTermsWithAi(
  productName: string,
  industry?: string
): Promise<string[]> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return [];
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const interaction = await Promise.race([
      ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: `Given a Tanzanian shop product name "${productName}" (industry: "${industry || 'RETAIL'}"), produce 2 concise, standard English/international image search queries (without prices, quantities like 1kg/strip unless helpful, or Swahili filler words) that find a clean product photo on Wikimedia Commons or Open Food Facts.`,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              queries: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['queries'],
          },
        },
        store: false,
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ]);
    const txt = interaction.output_text?.trim();
    if (!txt) return [];
    const parsed = JSON.parse(txt) as { queries?: string[] };
    return Array.isArray(parsed.queries)
      ? parsed.queries.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 2)
      : [];
  } catch {
    return [];
  }
}

async function queryWikimediaCommons(searchTerm: string): Promise<ProductPhotoCandidate[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search` +
      `&gsrnamespace=6&gsrlimit=6&gsrsearch=${encodeURIComponent(searchTerm)}` +
      `&prop=imageinfo&iiprop=url|mime&iiurlwidth=480&format=json`;
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'AvalonProductCatalog/1.0' },
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{ thumburl?: string; url?: string; mime?: string }>;
          }
        >;
      };
    };
    const pages = Object.values(data.query?.pages || {});
    const out: ProductPhotoCandidate[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      const mime = (info?.mime || '').toLowerCase();
      const thumb = info?.thumburl || info?.url || '';
      if (!thumb.startsWith('https://')) continue;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) continue;
      out.push({
        thumbUrl: thumb,
        title: (p.title || searchTerm).replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, ''),
        source: 'Wikimedia',
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function queryOpenFoodFacts(searchTerm: string): Promise<ProductPhotoCandidate[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url =
      `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(searchTerm)}` +
      `&search_simple=1&action=process&json=1&page_size=6&fields=product_name,image_front_small_url,image_small_url`;
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'AvalonProductCatalog/1.0' },
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      products?: Array<{
        product_name?: string;
        image_front_small_url?: string;
        image_small_url?: string;
      }>;
    };
    const out: ProductPhotoCandidate[] = [];
    for (const item of data.products || []) {
      const thumb = item.image_front_small_url || item.image_small_url || '';
      if (!thumb.startsWith('https://')) continue;
      out.push({
        thumbUrl: thumb,
        title: item.product_name?.trim() || searchTerm,
        source: 'OpenProductDB',
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchOnlineProductPhotos(params: {
  query: string;
  industry?: string;
}): Promise<{ candidates: ProductPhotoCandidate[]; normalizedQueries: string[] }> {
  const rawQuery = String(params.query || '').trim();
  if (!rawQuery) {
    return { candidates: [], normalizedQueries: [] };
  }

  const aiTerms = await generateSearchTermsWithAi(rawQuery, params.industry);
  const terms = Array.from(new Set([rawQuery, ...aiTerms])).slice(0, 3);

  const searches = await Promise.all(
    terms.flatMap((term) => [queryOpenFoodFacts(term), queryWikimediaCommons(term)])
  );

  const seenUrls = new Set<string>();
  const candidates: ProductPhotoCandidate[] = [];
  for (const list of searches) {
    for (const item of list) {
      if (seenUrls.has(item.thumbUrl)) continue;
      seenUrls.add(item.thumbUrl);
      candidates.push(item);
      if (candidates.length >= 8) break;
    }
    if (candidates.length >= 8) break;
  }

  return { candidates, normalizedQueries: terms };
}
