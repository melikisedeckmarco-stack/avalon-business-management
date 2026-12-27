import type { Business, BusinessBranch, PosSale } from '../businessTypes.ts';
import avalonEagleLogo from '../assets/avalon-eagle.png';
import { formatDateTime, formatTzs } from './formatters.ts';
import { renderAvalonSealCanvasImage } from './avalonSeal.ts';

export type ReceiptMediaFormat = 'PNG' | 'PDF';

export interface GeneratedReceiptMedia {
  format: ReceiptMediaFormat;
  mimeType: 'image/png' | 'application/pdf';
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
  return String(raw || 'AVALON')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'AVALON';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// Lightweight standards-compliant PDF-1.4 wrapper embedding a crisp JPEG receipt image
function buildSingleImagePdfBytes(
  jpegBytes: Uint8Array,
  imgWidthPx: number,
  imgHeightPx: number
): Uint8Array {
  const pageWidthPt = 420;
  const marginPt = 18;
  const drawWidthPt = pageWidthPt - marginPt * 2;
  const drawHeightPt = (imgHeightPx / imgWidthPx) * drawWidthPt;
  const pageHeightPt = Math.max(260, Math.round(drawHeightPt + marginPt * 2));

  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [0];
  let cursor = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    parts.push(b);
    cursor += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    parts.push(b);
    cursor += b.length;
  };

  const beginObj = (id: number) => {
    offsets[id] = cursor;
    pushStr(`${id} 0 obj\n`);
  };
  const endObj = () => {
    pushStr('\nendobj\n');
  };

  pushStr('%PDF-1.4\n%\xff\xff\xff\xff\n');

  beginObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  beginObj(2);
  pushStr('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  endObj();

  beginObj(3);
  pushStr(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt} ${pageHeightPt}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`
  );
  endObj();

  beginObj(4);
  pushStr(
    `<< /Type /XObject /Subtype /Image /Width ${imgWidthPx} /Height ${imgHeightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream');
  endObj();

  const contentStream = `q\n${drawWidthPt.toFixed(2)} 0 0 ${drawHeightPt.toFixed(2)} ${marginPt} ${(
    pageHeightPt -
    marginPt -
    drawHeightPt
  ).toFixed(2)} cm\n/Im0 Do\nQ\n`;
  beginObj(5);
  pushStr(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream`);
  endObj();

  const xrefOffset = cursor;
  pushStr(`xref\n0 6\n0000000000 65535 f \n`);
  for (let id = 1; id <= 5; id += 1) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const out = new Uint8Array(cursor);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

export async function renderPosReceiptCanvas(params: {
  business: Business;
  branch?: BusinessBranch;
  sale: PosSale;
  customerPhone?: string;
  promoToken?: { promoCode: string; tokenAmountTzs: number } | null;
}): Promise<HTMLCanvasElement> {
  const { business, branch, sale, customerPhone, promoToken } = params;
  const width = 760;
  const padX = 48;
  const contentW = width - padX * 2;

  // Measure item rows first so canvas height fits perfectly with generous spacing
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
  const paymentRows = Math.max(1, sale.payments.length) + (sale.changeDueTzs > 0 ? 1 : 0);

  const headerH = 210;
  const metaH = 128;
  const tableHeaderH = 44;
  const totalsH = 112 + extraTotalsRows * 32 + paymentRows * 28;
  const footerAndSealH = 248;
  const height = headerH + metaH + tableHeaderH + itemsHeight + totalsH + promoHeight + footerAndSealH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas haipatikani kwenye kifaa hiki.');

  // Load clean official seal (NO secret code!) + emblem logo
  const [logoImg, sealImg] = await Promise.all([
    loadLogoImage(),
    renderAvalonSealCanvasImage({
      variant: 'royal_blue',
      rotateDeg: -10,
      size: 360,
      ownerPrivateMark: null,
    }).catch(() => null),
  ]);

  // Crisp paper background + subtle outer border
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, width - 20, height - 20);

  // Subtle top navy brand banner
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
  ctx.font = '800 32px Georgia, "Times New Roman", serif';
  ctx.fillText(business.name.toUpperCase().slice(0, 32), titleX, 86);

  ctx.fillStyle = '#dbeafe';
  ctx.font = '600 18px "Segoe UI", system-ui, sans-serif';
  const branchLine = [branch?.name, branch?.phone ? `Simu: ${branch.phone}` : '']
    .filter(Boolean)
    .join(' · ');
  ctx.fillText(branchLine || 'AVALON BUSINESS SYSTEM', titleX, 118);

  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 15px "Courier New", monospace';
  ctx.fillText('RISITI RASMI  |  OFFICIAL RECEIPT', titleX, 150);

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

  // Footer & Stamped Clean Official AVALON Seal (NO secret code!)
  const sealY = Math.max(y + 18, height - footerAndSealH + 14);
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
  ctx.fillText('Asante kwa kufanya biashara nasi!', padX, sealY + 58);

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
    ctx.globalAlpha = 0.92;
    ctx.drawImage(sealImg, width - padX - 188, sealY + 18, 188, 188);
    ctx.restore();
  }

  // Bottom thin gold bar
  ctx.fillStyle = '#071942';
  ctx.fillRect(10, height - 22, width - 20, 12);

  return canvas;
}

export async function generatePosReceiptMedia(params: {
  business: Business;
  branch?: BusinessBranch;
  sale: PosSale;
  customerPhone?: string;
  promoToken?: { promoCode: string; tokenAmountTzs: number } | null;
  format: ReceiptMediaFormat;
}): Promise<GeneratedReceiptMedia> {
  const canvas = await renderPosReceiptCanvas(params);
  const safeRef = sanitizeFilePart(params.sale.receiptNumber);

  if (params.format === 'PNG') {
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
      fileName: `AVALON-RISITI-${safeRef}.png`,
      base64,
      blob,
      dataUrl: `data:image/png;base64,${base64}`,
    };
  }

  // PDF format wrapping high-resolution JPEG bytes of the receipt canvas
  const jpegBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Imeshindwa kutengeneza PDF ya risiti.'));
      },
      'image/jpeg',
      0.92
    );
  });
  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const pdfBytes = buildSingleImagePdfBytes(jpegBytes, canvas.width, canvas.height);
  const pdfArrayBuffer = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength
  ) as ArrayBuffer;
  const pdfBlob = new Blob([pdfArrayBuffer], { type: 'application/pdf' });
  const base64 = bytesToBase64(pdfBytes);

  return {
    format: 'PDF',
    mimeType: 'application/pdf',
    fileName: `AVALON-RISITI-${safeRef}.pdf`,
    base64,
    blob: pdfBlob,
    dataUrl: `data:application/pdf;base64,${base64}`,
  };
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
