import type {
  Business,
  BusinessBranch,
  CustomerCreditRepayment,
  PosSale,
} from '../businessTypes.ts';
import type { HotspotSession } from '../hotspotAndMessagingTypes.ts';
import type { Transaction } from '../types.ts';
import avalonEagleLogo from '../assets/avalon-eagle.png';
import {
  formatDateTime,
  formatTzs,
  PROVIDER_NAMES,
  resolveDisplayBranchPhone,
  TRANSACTION_TYPE_LABELS,
} from './formatters.ts';
import { renderAvalonSealCanvasImage } from './avalonSeal.ts';

export type ReceiptMediaFormat = 'PNG';

export interface GeneratedReceiptMedia {
  format: ReceiptMediaFormat;
  mimeType: 'image/png';
  fileName: string;
  base64: string;
  blob: Blob;
  dataUrl: string;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function loadLogoImage(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = avalonEagleLogo;
  });
}

function sanitizeFilePart(raw: string): string {
  return (
    String(raw || 'AVALON')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'AVALON'
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function canvasToPngReceiptMedia(
  canvas: HTMLCanvasElement,
  fileName: string
): Promise<GeneratedReceiptMedia> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Imeshindwa kutengeneza picha ya risiti.'));
    }, 'image/png');
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const base64 = bytesToBase64(bytes);
  return {
    format: 'PNG',
    mimeType: 'image/png',
    fileName,
    base64,
    blob,
    dataUrl: `data:image/png;base64,${base64}`,
  };
}

async function loadHeaderBranding(): Promise<{
  logoImg: HTMLImageElement | null;
  sealImg: HTMLImageElement | null;
}> {
  const [logoImg, sealImg] = await Promise.all([
    loadLogoImage(),
    renderAvalonSealCanvasImage({
      variant: 'royal_blue',
      rotateDeg: -10,
      size: 360,
      ownerPrivateMark: null,
    }).catch(() => null),
  ]);
  return { logoImg, sealImg };
}

function paintReceiptHeader(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  headerH: number;
  padX: number;
  logoImg: HTMLImageElement | null;
  title: string;
  subtitle: string;
  badgeText: string;
}): void {
  const { ctx, width, headerH, padX, logoImg, title, subtitle, badgeText } = params;

  ctx.fillStyle = '#071942';
  ctx.fillRect(10, 10, width - 20, headerH - 22);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(10, headerH - 12, width - 20, 8);

  if (logoImg) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(padX + 38, 92, 38, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(logoImg, padX, 54, 76, 76);
    ctx.restore();
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(padX + 38, 92, 39, 0, Math.PI * 2);
    ctx.stroke();
  }

  const titleX = logoImg ? padX + 98 : padX;
  ctx.fillStyle = '#fde68a';
  ctx.font = '800 30px Georgia, "Times New Roman", serif';
  ctx.fillText(title.toUpperCase().slice(0, 32), titleX, 86);

  ctx.fillStyle = '#dbeafe';
  ctx.font = '600 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(subtitle.slice(0, 52), titleX, 118);

  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 14px "Courier New", monospace';
  ctx.fillText(badgeText, titleX, 150);
}

function paintReceiptSealFooter(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  padX: number;
  sealY: number;
  sealImg: HTMLImageElement | null;
  thankYouLine?: string;
}): void {
  const {
    ctx,
    width,
    height,
    padX,
    sealY,
    sealImg,
    thankYouLine = 'Asante kwa kufanya biashara nasi!',
  } = params;

  ctx.strokeStyle = '#cbd5e1';
  ctx.setLineDash([6, 6]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, sealY);
  ctx.lineTo(width - padX, sealY);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#071942';
  ctx.font = '800 20px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(thankYouLine, padX, sealY + 58);

  ctx.fillStyle = '#475569';
  ctx.font = '500 16px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('Risiti hii imetolewa rasmi na mfumo wa', padX, sealY + 90);
  ctx.fillStyle = '#071942';
  ctx.font = '700 17px Georgia, "Times New Roman", serif';
  ctx.fillText('AVALON INVESTMENT BUSINESS SYSTEM', padX, sealY + 116);

  ctx.fillStyle = '#1e3a8a';
  ctx.font = '700 14px "Courier New", monospace';
  ctx.fillText('★ OFFICIAL VERIFIED RECEIPT ★', padX, sealY + 150);

  if (sealImg) {
    ctx.save();
    ctx.globalAlpha = 0.94;
    ctx.drawImage(sealImg, width - padX - 188, sealY + 18, 188, 188);
    ctx.restore();
  }

  ctx.fillStyle = '#071942';
  ctx.fillRect(10, height - 22, width - 20, 12);
}

export async function renderPosReceiptCanvas(params: {
  business: Business;
  branch?: BusinessBranch;
  sale: PosSale;
  customerPhone?: string;
  businessPhone?: string;
  promoToken?: { promoCode: string; tokenAmountTzs: number } | null;
}): Promise<HTMLCanvasElement> {
  const { business, branch, sale, customerPhone, businessPhone, promoToken } = params;
  const width = 760;
  const padX = 48;
  const contentW = width - padX * 2;

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('Canvas haipatikani kwenye kifaa hiki.');
  mctx.font = 'bold 21px "Segoe UI", system-ui, -apple-system, sans-serif';

  const wrappedItems = sale.items.map((li) => ({
    item: li,
    nameLines: wrapTextLines(mctx, li.productName, contentW - 190),
  }));

  const itemsHeight = wrappedItems.reduce(
    (sum, entry) => sum + entry.nameLines.length * 26 + 34,
    0
  );
  const discountTotal = sale.itemDiscountsTzs + sale.receiptDiscountTzs;
  const extraTotalsRows =
    (discountTotal > 0 ? 1 : 0) + (sale.taxTotalTzs > 0 ? 1 : 0);
  const promoHeight = promoToken ? 114 : 0;
  const paymentRows =
    Math.max(1, sale.payments.length) + (sale.changeDueTzs > 0 ? 1 : 0);

  const headerH = 210;
  const metaH = 128;
  const tableHeaderH = 44;
  const totalsH = 112 + extraTotalsRows * 32 + paymentRows * 28;
  const footerAndSealH = 248;
  const height =
    headerH + metaH + tableHeaderH + itemsHeight + totalsH + promoHeight + footerAndSealH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas haipatikani kwenye kifaa hiki.');

  const { logoImg, sealImg } = await loadHeaderBranding();

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, width - 20, height - 20);

  const displayBranchPhone = resolveDisplayBranchPhone(branch?.phone, businessPhone);
  const branchLine = [
    branch?.name,
    displayBranchPhone ? `Simu: ${displayBranchPhone}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  paintReceiptHeader({
    ctx,
    width,
    headerH,
    padX,
    logoImg,
    title: business.name,
    subtitle: branchLine || 'AVALON BUSINESS SYSTEM',
    badgeText: 'RISITI RASMI  |  OFFICIAL RECEIPT',
  });

  // Meta Info Block
  let y = headerH + 22;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(padX - 14, y - 14, contentW + 28, metaH - 22);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(padX - 14, y - 14, contentW + 28, metaH - 22);

  ctx.fillStyle = '#071942';
  ctx.font = '700 19px "Courier New", monospace';
  ctx.fillText(`Risiti: ${sale.receiptNumber}`, padX, y + 16);
  ctx.fillStyle = '#475569';
  ctx.font = '500 17px "Segoe UI", system-ui, sans-serif';
  const dateText = formatDateTime(sale.completedAt || sale.createdAt);
  ctx.textAlign = 'right';
  ctx.fillText(dateText, width - padX, y + 16);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#334155';
  ctx.font = '600 18px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`Mteja: ${sale.customerName || 'Walk-in'}`, padX, y + 52);
  ctx.textAlign = 'right';
  ctx.fillText(`Mhudumu: ${sale.cashierName}`, width - padX, y + 52);
  ctx.textAlign = 'left';

  if (customerPhone) {
    ctx.fillStyle = '#64748b';
    ctx.font = '500 16px "Courier New", monospace';
    ctx.fillText(`Simu: ${customerPhone}`, padX, y + 80);
  }

  y += metaH + 8;

  // Table Header
  ctx.fillStyle = '#071942';
  ctx.font = '700 16px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('BIDHAA', padX, y + 18);
  ctx.textAlign = 'right';
  ctx.fillText('JUMLA (TZS)', width - padX, y + 18);
  ctx.textAlign = 'left';
  y += 30;
  ctx.strokeStyle = '#071942';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();
  y += 14;

  // Items
  for (const entry of wrappedItems) {
    const { item, nameLines } = entry;
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 20px "Segoe UI", system-ui, sans-serif';
    nameLines.forEach((line, idx) => {
      ctx.fillText(line, padX, y + 20 + idx * 26);
    });
    const lineRightY = y + 20;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#071942';
    ctx.font = '700 20px "Courier New", monospace';
    ctx.fillText(formatTzs(item.lineTotalTzs), width - padX, lineRightY);
    ctx.textAlign = 'left';

    const subY = y + nameLines.length * 26 + 18;
    ctx.fillStyle = '#64748b';
    ctx.font = '500 16px "Courier New", monospace';
    ctx.fillText(`${item.quantity} × ${formatTzs(item.unitPriceTzs)}`, padX, subY);

    y = subY + 18;
    ctx.strokeStyle = '#e2e8f0';
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(padX, y - 4);
    ctx.lineTo(width - padX, y - 4);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Totals Section
  y += 14;
  ctx.font = '600 19px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('Jumla Ndogo (Subtotal)', padX, y + 18);
  ctx.textAlign = 'right';
  ctx.font = '600 19px "Courier New", monospace';
  ctx.fillText(formatTzs(sale.subtotalTzs), width - padX, y + 18);
  ctx.textAlign = 'left';
  y += 32;

  if (discountTotal > 0) {
    ctx.font = '600 19px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#b45309';
    ctx.fillText('Punguzo (Discount)', padX, y + 18);
    ctx.textAlign = 'right';
    ctx.font = '700 19px "Courier New", monospace';
    ctx.fillText(`-${formatTzs(discountTotal)}`, width - padX, y + 18);
    ctx.textAlign = 'left';
    y += 32;
  }

  if (sale.taxTotalTzs > 0) {
    ctx.font = '600 19px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#475569';
    ctx.fillText('Kodi (Tax)', padX, y + 18);
    ctx.textAlign = 'right';
    ctx.font = '600 19px "Courier New", monospace';
    ctx.fillText(formatTzs(sale.taxTotalTzs), width - padX, y + 18);
    ctx.textAlign = 'left';
    y += 32;
  }

  y += 6;
  ctx.fillStyle = '#071942';
  ctx.fillRect(padX - 10, y, contentW + 20, 56);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '800 22px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('JUMLA KUU', padX + 6, y + 36);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 26px "Courier New", monospace';
  ctx.fillText(formatTzs(sale.totalTzs), width - padX - 6, y + 37);
  ctx.textAlign = 'left';
  y += 74;

  // Payments
  for (const p of sale.payments) {
    ctx.fillStyle = '#334155';
    ctx.font = '600 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`Malipo (${p.method}${p.reference ? ` · ${p.reference}` : ''})`, padX, y + 16);
    ctx.textAlign = 'right';
    ctx.font = '600 17px "Courier New", monospace';
    ctx.fillText(formatTzs(p.amountTzs), width - padX, y + 16);
    ctx.textAlign = 'left';
    y += 28;
  }
  if (sale.changeDueTzs > 0) {
    ctx.fillStyle = '#065f46';
    ctx.font = '700 18px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Chenji (Change Due)', padX, y + 16);
    ctx.textAlign = 'right';
    ctx.font = '700 18px "Courier New", monospace';
    ctx.fillText(formatTzs(sale.changeDueTzs), width - padX, y + 16);
    ctx.textAlign = 'left';
    y += 28;
  }

  // Promo Spin Token Box
  if (promoToken) {
    y += 14;
    ctx.fillStyle = '#fffbeb';
    ctx.fillRect(padX, y, contentW, 92);
    ctx.strokeStyle = '#f59e0b';
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = 2;
    ctx.strokeRect(padX, y, contentW, 92);
    ctx.setLineDash([]);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#92400e';
    ctx.font = '800 15px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('ZAWADI YA PROMO SPIN TOKEN (BURE)', width / 2, y + 28);
    ctx.fillStyle = '#071942';
    ctx.font = '800 23px "Courier New", monospace';
    ctx.fillText(
      `${promoToken.promoCode} · ${formatTzs(promoToken.tokenAmountTzs)}`,
      width / 2,
      y + 58
    );
    ctx.fillStyle = '#475569';
    ctx.font = '500 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Tumia bure kwenye ukurasa wa /spin', width / 2, y + 80);
    ctx.textAlign = 'left';
    y += 110;
  }

  const sealY = Math.max(y + 18, height - footerAndSealH + 14);
  paintReceiptSealFooter({ ctx, width, height, padX, sealY, sealImg });

  return canvas;
}

export async function generatePosReceiptMedia(params: {
  business: Business;
  branch?: BusinessBranch;
  sale: PosSale;
  customerPhone?: string;
  businessPhone?: string;
  promoToken?: { promoCode: string; tokenAmountTzs: number } | null;
  format?: ReceiptMediaFormat;
}): Promise<GeneratedReceiptMedia> {
  const canvas = await renderPosReceiptCanvas(params);
  const safeRef = sanitizeFilePart(params.sale.receiptNumber);
  return canvasToPngReceiptMedia(canvas, `AVALON-RISITI-${safeRef}.png`);
}

export async function generateMoneyTxReceiptMedia(params: {
  tx: Transaction;
  branchName?: string;
  customerName?: string;
}): Promise<GeneratedReceiptMedia> {
  const { tx, branchName, customerName } = params;
  const width = 760;
  const padX = 48;
  const contentW = width - padX * 2;
  const headerH = 210;
  const rows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Kumbukumbu (Ref)', value: tx.reference, bold: true },
    { label: 'Tarehe & Muda', value: formatDateTime(tx.createdAt) },
    { label: 'Aina ya Muamala', value: TRANSACTION_TYPE_LABELS[tx.type] || tx.type },
    {
      label: 'Mtandao / Benki',
      value: tx.destinationProvider
        ? `${PROVIDER_NAMES[tx.provider]} → ${PROVIDER_NAMES[tx.destinationProvider]}`
        : PROVIDER_NAMES[tx.provider],
    },
    {
      label: 'Mteja / Akaunti',
      value: customerName ? `${customerName} (${tx.customerIdentifier})` : tx.customerIdentifier,
    },
    { label: 'Tawi (Branch)', value: branchName || tx.branchId },
    { label: 'Mhudumu (Agent)', value: tx.userName },
    { label: 'Hali (Status)', value: tx.status, bold: true },
  ];

  const rowsH = rows.length * 42 + 24;
  const amountBannerH = 92;
  const footerAndSealH = 248;
  const height = headerH + 34 + rowsH + amountBannerH + footerAndSealH + 20;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas haipatikani kwenye kifaa hiki.');

  const { logoImg, sealImg } = await loadHeaderBranding();

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, width - 20, height - 20);

  paintReceiptHeader({
    ctx,
    width,
    headerH,
    padX,
    logoImg,
    title: 'AVALON WAKALA',
    subtitle: branchName ? `Tawi: ${branchName}` : 'AVALON MONEY AGENCY SERVICES',
    badgeText: 'RISITI YA WAKALA  |  OFFICIAL RECEIPT',
  });

  let y = headerH + 28;
  // Highlight Amount Box
  ctx.fillStyle = '#071942';
  ctx.fillRect(padX, y, contentW, amountBannerH);
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2;
  ctx.strokeRect(padX, y, contentW, amountBannerH);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('KIASI CHA MUAMALA (AMOUNT)', padX + 20, y + 30);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 32px "Courier New", monospace';
  ctx.fillText(formatTzs(tx.amountTzs), padX + 20, y + 70);
  y += amountBannerH + 24;

  for (const row of rows) {
    ctx.fillStyle = '#64748b';
    ctx.font = '600 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(row.label, padX, y + 20);
    ctx.textAlign = 'right';
    ctx.fillStyle = row.bold ? '#071942' : '#0f172a';
    ctx.font = row.bold
      ? '800 18px "Courier New", monospace'
      : '600 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(String(row.value || '-').slice(0, 36), width - padX, y + 20);
    ctx.textAlign = 'left';

    y += 38;
    ctx.strokeStyle = '#e2e8f0';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(width - padX, y);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 4;
  }

  const sealY = Math.max(y + 18, height - footerAndSealH + 14);
  paintReceiptSealFooter({
    ctx,
    width,
    height,
    padX,
    sealY,
    sealImg,
    thankYouLine: 'Asante kwa kufanya muamala na AVALON!',
  });

  const safeRef = sanitizeFilePart(tx.reference);
  return canvasToPngReceiptMedia(canvas, `AVALON-WAKALA-${safeRef}.png`);
}

export async function generateCreditRepaymentReceiptMedia(params: {
  businessName: string;
  customerName: string;
  customerPhone?: string;
  repayment: CustomerCreditRepayment;
}): Promise<GeneratedReceiptMedia> {
  const { businessName, customerName, customerPhone, repayment } = params;
  const width = 760;
  const padX = 48;
  const contentW = width - padX * 2;
  const headerH = 210;
  const methodLabel =
    repayment.method === 'MOBILE_MONEY'
      ? 'Simu (Mobile Money)'
      : repayment.method === 'BANK'
      ? 'Benki (Bank)'
      : 'Taslimu (Cash)';

  const rows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Mteja', value: customerName, bold: true },
    ...(customerPhone ? [{ label: 'Simu', value: customerPhone }] : []),
    { label: 'Tarehe ya Malipo', value: formatDateTime(repayment.createdAt) },
    { label: 'Njia ya Malipo', value: methodLabel },
    ...(repayment.reference ? [{ label: 'Kumbukumbu', value: repayment.reference }] : []),
    { label: 'Deni la Awali', value: formatTzs(repayment.balanceBeforeTzs) },
    { label: 'Salio Lililobaki', value: formatTzs(repayment.balanceAfterTzs), bold: true },
    { label: 'Aliyepokea', value: repayment.recordedByName },
  ];

  const bannerH = 96;
  const statusBoxH = 52;
  const rowsH = rows.length * 42 + 24;
  const footerAndSealH = 248;
  const height = headerH + 34 + bannerH + statusBoxH + rowsH + footerAndSealH + 24;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas haipatikani kwenye kifaa hiki.');

  const { logoImg, sealImg } = await loadHeaderBranding();

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, width - 20, height - 20);

  paintReceiptHeader({
    ctx,
    width,
    headerH,
    padX,
    logoImg,
    title: businessName,
    subtitle: 'RISITI YA MALIPO YA DENI',
    badgeText: 'CREDIT REPAYMENT RECEIPT  |  AVALON',
  });

  let y = headerH + 28;
  ctx.fillStyle = '#064e3b';
  ctx.fillRect(padX, y, contentW, bannerH);
  ctx.fillStyle = '#a7f3d0';
  ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('KIASI KILICHOLIPWA (PAID NOW)', padX + 20, y + 32);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 32px "Courier New", monospace';
  ctx.fillText(formatTzs(repayment.amountTzs), padX + 20, y + 72);
  y += bannerH + 14;

  ctx.fillStyle = repayment.paidInFull ? '#ecfdf5' : '#fffbeb';
  ctx.fillRect(padX, y, contentW, statusBoxH);
  ctx.strokeStyle = repayment.paidInFull ? '#10b981' : '#f59e0b';
  ctx.lineWidth = 2;
  ctx.strokeRect(padX, y, contentW, statusBoxH);
  ctx.fillStyle = repayment.paidInFull ? '#065f46' : '#92400e';
  ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(
    repayment.paidInFull
      ? 'HALI: AMELIPA DENI LOTE (TZS 0)'
      : 'HALI: MALIPO YA SEHEMU (PARTIAL PAYMENT)',
    width / 2,
    y + 33
  );
  ctx.textAlign = 'left';
  y += statusBoxH + 22;

  for (const row of rows) {
    ctx.fillStyle = '#64748b';
    ctx.font = '600 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(row.label, padX, y + 20);
    ctx.textAlign = 'right';
    ctx.fillStyle = row.bold ? '#071942' : '#0f172a';
    ctx.font = row.bold
      ? '800 18px "Courier New", monospace'
      : '600 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(String(row.value || '-').slice(0, 36), width - padX, y + 20);
    ctx.textAlign = 'left';
    y += 38;
    ctx.strokeStyle = '#e2e8f0';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(width - padX, y);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 4;
  }

  const sealY = Math.max(y + 18, height - footerAndSealH + 14);
  paintReceiptSealFooter({
    ctx,
    width,
    height,
    padX,
    sealY,
    sealImg,
    thankYouLine: 'Asante kwa uaminifu wako!',
  });

  const safeRef = sanitizeFilePart(repayment.id);
  return canvasToPngReceiptMedia(canvas, `AVALON-DENI-${safeRef}.png`);
}

export async function generateHotspotVoucherReceiptMedia(params: {
  session: HotspotSession;
}): Promise<GeneratedReceiptMedia> {
  const { session } = params;
  const width = 760;
  const padX = 48;
  const contentW = width - padX * 2;
  const headerH = 210;
  const voucherBoxH = 122;
  const rows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Kifurushi (Plan)', value: session.planName, bold: true },
    { label: 'Malipo', value: `${formatTzs(session.amountTzs)} (${session.paymentMethod})` },
    { label: 'Muda wa Kuanza', value: formatDateTime(session.startedAt) },
    { label: 'Muda wa Kuisha', value: formatDateTime(session.expiresAt), bold: true },
    { label: 'Mteja', value: session.customerName || 'Wi-Fi Guest' },
    ...(session.customerPhone ? [{ label: 'Simu', value: session.customerPhone }] : []),
    { label: 'Mhudumu', value: session.createdByName },
  ];
  const rowsH = rows.length * 42 + 20;
  const footerAndSealH = 248;
  const height = headerH + 34 + voucherBoxH + rowsH + footerAndSealH + 24;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas haipatikani kwenye kifaa hiki.');

  const { logoImg, sealImg } = await loadHeaderBranding();

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, width - 20, height - 20);

  paintReceiptHeader({
    ctx,
    width,
    headerH,
    padX,
    logoImg,
    title: 'AVALON WI-FI HOTSPOT',
    subtitle: session.routerName ? `Router: ${session.routerName}` : 'HIGH-SPEED WI-FI ACCESS',
    badgeText: 'VOCHA RASMI YA WI-FI  |  VOUCHER RECEIPT',
  });

  let y = headerH + 26;
  ctx.fillStyle = '#071942';
  ctx.fillRect(padX, y, contentW, voucherBoxH);
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(padX, y, contentW, voucherBoxH);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('KODI YAKO YA KUUNGANISHA WI-FI (VOUCHER CODE)', width / 2, y + 34);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px "Courier New", monospace';
  ctx.fillText(session.voucherCode, width / 2, y + 84);
  ctx.fillStyle = '#bfdbfe';
  ctx.font = '600 14px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('Ingiza kodi hii kwenye ukurasa wa Wi-Fi login', width / 2, y + 108);
  ctx.textAlign = 'left';
  y += voucherBoxH + 24;

  for (const row of rows) {
    ctx.fillStyle = '#64748b';
    ctx.font = '600 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(row.label, padX, y + 20);
    ctx.textAlign = 'right';
    ctx.fillStyle = row.bold ? '#071942' : '#0f172a';
    ctx.font = row.bold
      ? '800 18px "Courier New", monospace'
      : '600 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(String(row.value || '-').slice(0, 36), width - padX, y + 20);
    ctx.textAlign = 'left';
    y += 38;
    ctx.strokeStyle = '#e2e8f0';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(width - padX, y);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 4;
  }

  const sealY = Math.max(y + 18, height - footerAndSealH + 14);
  paintReceiptSealFooter({
    ctx,
    width,
    height,
    padX,
    sealY,
    sealImg,
    thankYouLine: 'Furahia mtandao wa kasi wa AVALON!',
  });

  const safeRef = sanitizeFilePart(session.voucherCode);
  return canvasToPngReceiptMedia(canvas, `AVALON-WIFI-${safeRef}.png`);
}

export function triggerDownloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function shareReceiptFileOrDownload(
  media: GeneratedReceiptMedia,
  caption: string
): Promise<'SHARED' | 'DOWNLOADED'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([media.blob], media.fileName, { type: media.mimeType });
      const navWithCanShare = navigator as Navigator & {
        canShare?: (data: { files?: File[] }) => boolean;
      };
      if (!navWithCanShare.canShare || navWithCanShare.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: media.fileName,
          text: caption,
        });
        return 'SHARED';
      }
    } catch {
      // User dismissed share sheet or browser refused file share -> fall through cleanly
    }
  }
  triggerDownloadBlob(media.blob, media.fileName);
  return 'DOWNLOADED';
}
