import avalonEagleLogo from '../assets/avalon-eagle.png';

export type SealVariant = 'gold_navy' | 'royal_blue' | 'crimson_red';

// Public-facing receipt seal line (no private registry code exposed publicly or to staff)
export const AVALON_RECEIPT_SEAL_LINE = '★ AVALON INVESTMENT · OFFICIAL SEAL ★';

// Owner-only payload fetched exclusively from authenticated Owner backend route
export interface OwnerSealSecretPayload {
  registrySerial: string;
  hexSignature: string;
  integrityTag: string;
  authCode: string;
  outerNotches: number;
  innerStuds: number;
  sideStars: number;
  noteSw: string;
  noteEn: string;
}

// Clean sovereign ring geometry counts (no plain-text date strings in client code)
const OUTER_RING_TICKS = 99;
const INNER_RING_STUDS = 13;
const FLANK_STAR_COUNT = 6;

export interface SealThemePalette {
  outerRing: string;
  innerRing: string;
  fillBg: string;
  textPrimary: string;
  textAccent: string;
  notchColor: string;
  starColor: string;
  centerBg: string;
}

export const SEAL_THEMES: Record<SealVariant, SealThemePalette> = {
  gold_navy: {
    outerRing: '#d97706',
    innerRing: '#f59e0b',
    fillBg: '#071942',
    textPrimary: '#fde68a',
    textAccent: '#f59e0b',
    notchColor: '#fbbf24',
    starColor: '#fbbf24',
    centerBg: '#04102b',
  },
  royal_blue: {
    outerRing: '#1d4ed8',
    innerRing: '#1e3a8a',
    fillBg: 'transparent',
    textPrimary: '#1e3a8a',
    textAccent: '#1d4ed8',
    notchColor: '#1e40af',
    starColor: '#1d4ed8',
    centerBg: 'transparent',
  },
  crimson_red: {
    outerRing: '#b91c1c',
    innerRing: '#991b1b',
    fillBg: 'transparent',
    textPrimary: '#991b1b',
    textAccent: '#b91c1c',
    notchColor: '#991b1b',
    starColor: '#b91c1c',
    centerBg: 'transparent',
  },
};

export interface BuildSealSvgOptions {
  variant?: SealVariant;
  size?: number;
  rotateDeg?: number;
  eagleHref?: string;
  idPrefix?: string;
  // Strictly optional & only passed by the authenticated Owner when exporting Private Edition
  ownerPrivateMark?: {
    registrySerial: string;
    hexSignature: string;
    integrityTag: string;
  } | null;
}

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildRadialTicksMarkup(
  count: number,
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  stroke: string,
  strokeWidth: number,
  opacity: number
): string {
  const lines: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const angleRad = ((i / count) * 360 - 90) * (Math.PI / 180);
    const x1 = cx + Math.cos(angleRad) * rInner;
    const y1 = cy + Math.sin(angleRad) * rInner;
    const x2 = cx + Math.cos(angleRad) * rOuter;
    const y2 = cy + Math.sin(angleRad) * rOuter;
    lines.push(
      `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" opacity="${opacity}" />`
    );
  }
  return lines.join('');
}

function buildSixStarsMarkup(cx: number, cy: number, radius: number, color: string): string {
  const anglesDeg = [171, 180, 189, -9, 0, 9];
  return anglesDeg.slice(0, FLANK_STAR_COUNT)
    .map((deg) => {
      const rad = (deg * Math.PI) / 180;
      const sx = cx + Math.cos(rad) * radius;
      const sy = cy + Math.sin(rad) * radius;
      return `<text x="${sx.toFixed(2)}" y="${(sy + 3.2).toFixed(2)}" fill="${color}" font-size="9.5" text-anchor="middle" font-family="Georgia, serif">★</text>`;
    })
    .join('');
}

function buildInnerDotsMarkup(count: number, cx: number, cy: number, radius: number, color: string): string {
  const dots: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const angleRad = ((i / count) * 360 - 90) * (Math.PI / 180);
    const dx = cx + Math.cos(angleRad) * radius;
    const dy = cy + Math.sin(angleRad) * radius;
    dots.push(`<circle cx="${dx.toFixed(2)}" cy="${dy.toFixed(2)}" r="1.9" fill="${color}" opacity="0.92" />`);
  }
  return dots.join('');
}

export function buildAvalonSealSvgMarkup(options: BuildSealSvgOptions = {}): string {
  const {
    variant = 'gold_navy',
    size = 360,
    rotateDeg = 0,
    eagleHref = avalonEagleLogo,
    idPrefix = 'avalon-seal',
    ownerPrivateMark = null,
  } = options;

  const palette = SEAL_THEMES[variant];
  const isInk = variant !== 'gold_navy';
  const cx = 180;
  const cy = 180;

  const safePrefix = idPrefix.replace(/[^a-zA-Z0-9_-]/g, '');
  const topArcId = `${safePrefix}-top-arc`;
  const bottomArcId = `${safePrefix}-bot-arc`;
  const microArcId = `${safePrefix}-micro-arc`;
  const clipId = `${safePrefix}-eagle-clip`;
  const goldGradId = `${safePrefix}-gold-grad`;
  const navyGradId = `${safePrefix}-navy-grad`;
  const inkFilterId = `${safePrefix}-ink-tint`;

  const outerNotches = buildRadialTicksMarkup(
    OUTER_RING_TICKS,
    cx,
    cy,
    158,
    165,
    palette.notchColor,
    isInk ? 1.4 : 1.15,
    isInk ? 0.65 : 0.72
  );

  const innerCardinalDots = buildInnerDotsMarkup(
    INNER_RING_STUDS,
    cx,
    cy,
    90.2,
    palette.innerRing
  );

  const sixStars = buildSixStarsMarkup(cx, cy, 134, palette.starColor);

  const colorFilterDef =
    variant === 'royal_blue'
      ? `<filter id="${inkFilterId}" color-interpolation-filters="sRGB">
          <feColorMatrix type="saturate" values="0" />
          <feComponentTransfer>
            <feFuncR type="linear" slope="0.16" intercept="0.06" />
            <feFuncG type="linear" slope="0.28" intercept="0.12" />
            <feFuncB type="linear" slope="0.72" intercept="0.26" />
          </feComponentTransfer>
        </filter>`
      : variant === 'crimson_red'
        ? `<filter id="${inkFilterId}" color-interpolation-filters="sRGB">
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncR type="linear" slope="0.78" intercept="0.22" />
              <feFuncG type="linear" slope="0.16" intercept="0.02" />
              <feFuncB type="linear" slope="0.16" intercept="0.02" />
            </feComponentTransfer>
          </filter>`
        : '';

  const ringStroke = variant === 'gold_navy' ? `url(#${goldGradId})` : palette.outerRing;
  const bgFill = variant === 'gold_navy' ? `url(#${navyGradId})` : 'none';
  const centerFill = variant === 'gold_navy' ? palette.centerBg : 'none';
  const imgFilterAttr = isInk ? `filter="url(#${inkFilterId})"` : '';

  const bottomText = ownerPrivateMark
    ? `OFFICIAL SEAL · ${escapeXml(ownerPrivateMark.registrySerial)}`
    : 'OFFICIAL SEAL · TANZANIA';
  const microLine = ownerPrivateMark
    ? `REG ${escapeXml(ownerPrivateMark.hexSignature)} · VERIFIED ${escapeXml(ownerPrivateMark.integrityTag)}`
    : 'VERIFIED OFFICIAL DOCUMENT SEAL';
  const descText = ownerPrivateMark
    ? `AVALON Official Seal Private Edition ${escapeXml(ownerPrivateMark.registrySerial)}`
    : 'AVALON INVESTMENT Official Seal';

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="0 0 360 360" role="img" aria-label="AVALON INVESTMENT Official Seal">
  <title>AVALON INVESTMENT Official Seal</title>
  <desc>${descText}</desc>
  <defs>
    <linearGradient id="${goldGradId}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#fef08a" />
      <stop offset="42%" stop-color="#f59e0b" />
      <stop offset="78%" stop-color="#b45309" />
      <stop offset="100%" stop-color="#fde68a" />
    </linearGradient>
    <radialGradient id="${navyGradId}" cx="50%" cy="38%" r="68%">
      <stop offset="0%" stop-color="#0d2a6b" />
      <stop offset="68%" stop-color="#071942" />
      <stop offset="100%" stop-color="#040d24" />
    </radialGradient>
    <clipPath id="${clipId}">
      <circle cx="${cx}" cy="${cy}" r="83" />
    </clipPath>
    <path id="${topArcId}" d="M 52,180 A 128,128 0 1,1 308,180" />
    <path id="${bottomArcId}" d="M 41,180 A 139,139 0 1,0 319,180" />
    <path id="${microArcId}" d="M 79,180 A 101,101 0 1,0 281,180" />
    ${colorFilterDef}
  </defs>
  <g transform="rotate(${rotateDeg} ${cx} ${cy})">
    <circle cx="${cx}" cy="${cy}" r="170" fill="${bgFill}" stroke="${ringStroke}" stroke-width="5.5" />
    <circle cx="${cx}" cy="${cy}" r="161" fill="none" stroke="${ringStroke}" stroke-width="1.3" opacity="0.88" />
    ${outerNotches}
    <circle cx="${cx}" cy="${cy}" r="154" fill="none" stroke="${ringStroke}" stroke-width="2" />
    <circle cx="${cx}" cy="${cy}" r="113" fill="none" stroke="${ringStroke}" stroke-width="2.4" />
    ${sixStars}
    <circle cx="${cx}" cy="${cy}" r="94" fill="${centerFill}" stroke="${ringStroke}" stroke-width="1.6" />
    ${innerCardinalDots}
    <circle cx="${cx}" cy="${cy}" r="86" fill="none" stroke="${palette.innerRing}" stroke-width="0.8" stroke-dasharray="3 2.5" opacity="0.78" />
    <image href="${escapeXml(eagleHref)}" xlink:href="${escapeXml(eagleHref)}" x="97" y="97" width="166" height="166" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" opacity="${isInk ? '0.82' : '0.96'}" ${imgFilterAttr} />
    ${
      isInk
        ? `<circle cx="${cx}" cy="${cy}" r="83" fill="${palette.outerRing}" opacity="0.08" />`
        : `<circle cx="${cx}" cy="${cy}" r="83" fill="none" stroke="#fde68a" stroke-width="1.2" opacity="0.52" />`
    }
    <text fill="${palette.textPrimary}" font-family="Georgia, 'Times New Roman', serif" font-size="19.5" font-weight="800" letter-spacing="3.2">
      <textPath href="#${topArcId}" xlink:href="#${topArcId}" startOffset="50%" text-anchor="middle">AVALON INVESTMENT</textPath>
    </text>
    <text fill="${palette.textPrimary}" font-family="Georgia, 'Times New Roman', serif" font-size="${ownerPrivateMark ? '12.5' : '13.5'}" font-weight="700" letter-spacing="${ownerPrivateMark ? '1.8' : '2.2'}">
      <textPath href="#${bottomArcId}" xlink:href="#${bottomArcId}" startOffset="50%" text-anchor="middle">${bottomText}</textPath>
    </text>
    <text fill="${palette.textAccent}" font-family="'Courier New', monospace" font-size="6.9" font-weight="700" letter-spacing="1.4" opacity="${isInk ? '0.78' : '0.74'}">
      <textPath href="#${microArcId}" xlink:href="#${microArcId}" startOffset="50%" text-anchor="middle">${microLine}</textPath>
    </text>
  </g>
</svg>`;
}

export async function loadImageAsDataUrl(src: string): Promise<string> {
  if (src.startsWith('data:')) return src;
  const res = await fetch(src);
  const blob = await res.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || src));
    reader.onerror = () => reject(new Error('Failed to inline emblem image'));
    reader.readAsDataURL(blob);
  });
}

export async function renderAvalonSealCanvasImage(options: {
  variant?: SealVariant;
  rotateDeg?: number;
  size?: number;
  ownerPrivateMark?: BuildSealSvgOptions['ownerPrivateMark'];
}): Promise<HTMLImageElement> {
  const { variant = 'royal_blue', rotateDeg = -10, size = 320, ownerPrivateMark = null } = options;
  const eagleDataUrl = await loadImageAsDataUrl(avalonEagleLogo).catch(() => avalonEagleLogo);
  const svgMarkup = buildAvalonSealSvgMarkup({
    variant,
    size,
    rotateDeg,
    eagleHref: eagleDataUrl,
    idPrefix: `av-seal-canvas-${variant}`,
    ownerPrivateMark,
  });
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Imeshindwa kuandaa picha ya muhuri.'));
      el.src = svgUrl;
    });
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(svgUrl), 3000);
  }
}

export async function downloadAvalonSealSvg(
  variant: SealVariant,
  rotateDeg = 0,
  ownerPrivateMark?: BuildSealSvgOptions['ownerPrivateMark']
): Promise<void> {
  const eagleDataUrl = await loadImageAsDataUrl(avalonEagleLogo).catch(() => avalonEagleLogo);
  const svgMarkup = buildAvalonSealSvgMarkup({
    variant,
    size: 1024,
    rotateDeg,
    eagleHref: eagleDataUrl,
    idPrefix: `avalon-seal-dl-${variant}`,
    ownerPrivateMark,
  });
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `AVALON-OFFICIAL-SEAL-${variant}${ownerPrivateMark ? '-OWNER' : ''}.svg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadAvalonSealPng(
  variant: SealVariant,
  rotateDeg = 0,
  pxSize = 1024,
  ownerPrivateMark?: BuildSealSvgOptions['ownerPrivateMark']
): Promise<void> {
  const img = await renderAvalonSealCanvasImage({
    variant,
    rotateDeg,
    size: pxSize,
    ownerPrivateMark,
  });

  const canvas = document.createElement('canvas');
  canvas.width = pxSize;
  canvas.height = pxSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas haipatikani kwenye kivinjari hiki.');
  ctx.clearRect(0, 0, pxSize, pxSize);
  ctx.drawImage(img, 0, 0, pxSize, pxSize);

  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Imeshindwa kutengeneza faili la PNG.'));
    }, 'image/png');
  });

  const pngUrl = URL.createObjectURL(pngBlob);
  const a = document.createElement('a');
  a.href = pngUrl;
  a.download = `AVALON-OFFICIAL-SEAL-${variant}${ownerPrivateMark ? '-OWNER' : ''}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(pngUrl), 1500);
}
