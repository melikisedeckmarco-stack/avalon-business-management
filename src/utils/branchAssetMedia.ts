import avalonEagleLogo from '../assets/avalon-eagle.png';
import { renderAvalonSealCanvasImage } from './avalonSeal.ts';
import { formatDateTime } from './formatters.ts';

export interface PrintableBranchAsset {
  id: string;
  branchId: string;
  branchName: string;
  itemName: string;
  category: string;
  barcode: string;
  serialNumber: string;
  qty: number;
  condition: string;
  assignedStaffName: string;
  assignedStaffPhone: string;
  ownerSignature: string;
  staffSignature: string;
  notes: string;
  createdAt: string;
}

const CODE39_PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  '*': 'nwnnwnwnn',
};

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function sanitizeFilePart(raw: string): string {
  return (
    String(raw || 'AVALON-ASSET')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'AVALON-ASSET'
  );
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${cur} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      cur = candidate;
    } else {
      lines.push(cur);
      cur = words[i];
    }
  }
  lines.push(cur);
  return lines;
}

function drawCode39OnCanvas(
  ctx: CanvasRenderingContext2D,
  value: string,
  centerX: number,
  topY: number,
  barHeight: number,
  narrow = 2.6,
  wide = 6.5,
  gap = 2.6
): number {
  const clean = `*${String(value || '').toUpperCase().replace(/[^0-9A-Z\- .]/g, '')}*`;
  let totalW = 0;
  for (let c = 0; c < clean.length; c += 1) {
    const pat = CODE39_PATTERNS[clean[c]] || CODE39_PATTERNS['-'];
    for (let i = 0; i < pat.length; i += 1) {
      totalW += pat[i] === 'w' ? wide : narrow;
    }
    totalW += gap;
  }
  let x = centerX - totalW / 2;
  ctx.fillStyle = '#0f172a';
  for (let c = 0; c < clean.length; c += 1) {
    const pat = CODE39_PATTERNS[clean[c]] || CODE39_PATTERNS['-'];
    for (let i = 0; i < pat.length; i += 1) {
      const w = pat[i] === 'w' ? wide : narrow;
      if (i % 2 === 0) {
        ctx.fillRect(x, topY, w, barHeight);
      }
      x += w;
    }
    x += gap;
  }
  return totalW;
}

// Standards-compliant single-page A4 PDF-1.4 wrapper embedding a crisp JPEG canvas render
function buildSinglePageA4PdfBlob(
  jpegBytes: Uint8Array,
  widthPx: number,
  heightPx: number
): Blob {
  const pageWidthPt = 595;
  const pageHeightPt = 842;
  const marginPt = 16;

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
  const endObj = () => pushStr('\nendobj\n');

  pushStr('%PDF-1.4\n%\xff\xff\xff\xff\n');
  beginObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();
  beginObj(2);
  pushStr('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  endObj();

  const maxDrawW = pageWidthPt - marginPt * 2;
  const maxDrawH = pageHeightPt - marginPt * 2;
  const ratio = heightPx / widthPx;
  let drawW = maxDrawW;
  let drawH = drawW * ratio;
  if (drawH > maxDrawH) {
    drawH = maxDrawH;
    drawW = drawH / ratio;
  }
  const offsetX = (pageWidthPt - drawW) / 2;
  const offsetY = pageHeightPt - marginPt - drawH;

  beginObj(3);
  pushStr(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt} ${pageHeightPt}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`
  );
  endObj();

  beginObj(4);
  pushStr(
    `<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream');
  endObj();

  const stream = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${offsetX.toFixed(2)} ${offsetY.toFixed(2)} cm\n/Im0 Do\nQ\n`;
  beginObj(5);
  pushStr(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  endObj();

  const xrefOffset = cursor;
  pushStr('xref\n0 6\n0000000000 65535 f \n');
  for (let id = 1; id <= 5; id += 1) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(cursor);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return new Blob([out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength)], {
    type: 'application/pdf',
  });
}

async function renderCertificateCanvas(
  asset: PrintableBranchAsset,
  lang: 'sw' | 'en'
): Promise<HTMLCanvasElement> {
  const width = 1120;
  const height = 1584; // A4 ratio
  const padX = 68;
  const contentW = width - padX * 2;

  const [logoImg, sealImg, ownerSigImg, staffSigImg] = await Promise.all([
    loadImage(avalonEagleLogo),
    renderAvalonSealCanvasImage({
      variant: 'gold_navy',
      size: 280,
      rotateDeg: -6,
      ownerPrivateMark: null,
    }).catch(() => null),
    asset.ownerSignature.startsWith('data:image')
      ? loadImage(asset.ownerSignature)
      : Promise.resolve(null),
    asset.staffSignature.startsWith('data:image')
      ? loadImage(asset.staffSignature)
      : Promise.resolve(null),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas haipatikani kwenye kifaa hiki.');

  // Background + double executive border
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#071942';
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, width - 48, height - 48);
  ctx.strokeStyle = '#d97706';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(32, 32, width - 64, height - 64);

  // Header Banner
  const hdrY = 58;
  ctx.fillStyle = '#071942';
  ctx.fillRect(padX, hdrY, contentW, 146);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(padX, hdrY + 140, contentW, 6);

  if (logoImg) {
    ctx.drawImage(logoImg, padX + 22, hdrY + 24, 92, 92);
  }
  ctx.fillStyle = '#fde68a';
  ctx.font = '800 32px Georgia, "Times New Roman", serif';
  ctx.fillText('AVALON INVESTMENT', padX + 132, hdrY + 54);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 20px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(
    lang === 'sw'
      ? 'HATI RASMI YA MAKABIDHIANO YA MALI & VITENDEA KAZI'
      : 'OFFICIAL BRANCH ASSET & EQUIPMENT HANDOVER CERTIFICATE',
    padX + 132,
    hdrY + 88
  );
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 17px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(
    `${lang === 'sw' ? 'Tawi / Duka' : 'Branch / Store'}: ${asset.branchName}   ·   Barcode: ${asset.barcode}`,
    padX + 132,
    hdrY + 118
  );

  // Details Card
  let y = hdrY + 190;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(padX, y, contentW, 270);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(padX, y, contentW, 270);

  const drawField = (label: string, val: string, x: number, fy: number, w: number) => {
    ctx.fillStyle = '#64748b';
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(label.toUpperCase(), x, fy);
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 21px "Segoe UI", system-ui, sans-serif';
    const lines = wrapText(ctx, val || '—', w).slice(0, 2);
    lines.forEach((ln, idx) => ctx.fillText(ln, x, fy + 28 + idx * 26));
  };

  drawField(
    lang === 'sw' ? 'Jina la Kifaa / Mali' : 'Item / Device Name',
    asset.itemName,
    padX + 28,
    y + 38,
    contentW / 2 - 42
  );
  drawField(
    lang === 'sw' ? 'Kundi / Aina' : 'Category',
    asset.category,
    padX + contentW / 2 + 12,
    y + 38,
    contentW / 2 - 42
  );
  drawField(
    'Serial Number / IMEI',
    asset.serialNumber || 'S/N-N/A',
    padX + 28,
    y + 128,
    contentW / 2 - 42
  );
  drawField(
    lang === 'sw' ? 'Hali & Idadi' : 'Condition & Qty',
    `${asset.condition}  ·  x${asset.qty}`,
    padX + contentW / 2 + 12,
    y + 128,
    contentW / 2 - 42
  );
  drawField(
    lang === 'sw' ? 'Mpokeaji (Mfanyakazi)' : 'Assigned Staff',
    `${asset.assignedStaffName} (${asset.assignedStaffPhone || '—'})`,
    padX + 28,
    y + 206,
    contentW / 2 - 42
  );
  drawField(
    lang === 'sw' ? 'Tarehe ya Makabidhiano' : 'Handover Date',
    formatDateTime(asset.createdAt),
    padX + contentW / 2 + 12,
    y + 206,
    contentW / 2 - 42
  );

  // Printable Barcode Box
  y += 310;
  ctx.save();
  ctx.setLineDash([10, 6]);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(padX, y, contentW, 200);
  ctx.restore();

  ctx.fillStyle = '#071942';
  ctx.textAlign = 'center';
  ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(
    lang === 'sw'
      ? 'LEBO YA BARCODE — KATA NA UBANDIKE KWENYE KIFAA HUSIKA'
      : 'BARCODE STICKER — CUT AND AFFIX TO THE ASSIGNED ASSET',
    width / 2,
    y + 34
  );
  drawCode39OnCanvas(ctx, asset.barcode, width / 2, y + 52, 86, 2.7, 6.8, 2.7);
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 26px "Courier New", monospace';
  ctx.fillText(asset.barcode, width / 2, y + 174);
  ctx.textAlign = 'left';

  // Notes & Declaration Block
  y += 240;
  ctx.fillStyle = '#071942';
  ctx.font = '800 18px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(
    lang === 'sw'
      ? 'MASHARTI NA MAELEZO YA MAKABIDHIANO'
      : 'HANDOVER TERMS & NOTES',
    padX,
    y + 22
  );

  ctx.fillStyle = '#334155';
  ctx.font = '500 17px "Segoe UI", system-ui, sans-serif';
  const declaration =
    lang === 'sw'
      ? 'Mfanyakazi aliyetajwa hapa chini anakiri kupokea kifaa/mali hii ikiwa katika hali iliyoainishwa hapo juu kwa ajili ya matumizi rasmi ya kituo/duka. Atawajibika kuitunza na kuirudisha wakati wowote itakapohitajika na uongozi wa kampuni.'
      : 'The staff member named above acknowledges receiving this asset in the stated condition for official branch operations, and agrees to keep it safe and return it upon request by company management.';
  const declLines = wrapText(ctx, declaration, contentW);
  declLines.forEach((ln, idx) => ctx.fillText(ln, padX, y + 58 + idx * 26));

  let noteY = y + 58 + declLines.length * 26 + 22;
  if (asset.notes) {
    ctx.fillStyle = '#fef3c7';
    const noteLines = wrapText(ctx, `"${asset.notes}"`, contentW - 36).slice(0, 4);
    const boxH = Math.max(56, 26 + noteLines.length * 25);
    ctx.fillRect(padX, noteY, contentW, boxH);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(padX, noteY, contentW, boxH);
    ctx.fillStyle = '#78350f';
    ctx.font = 'italic 17px "Segoe UI", system-ui, sans-serif';
    noteLines.forEach((ln, idx) => ctx.fillText(ln, padX + 18, noteY + 34 + idx * 25));
    noteY += boxH + 34;
  } else {
    noteY += 32;
  }

  // Signatures Section
  const sigY = Math.max(noteY, 1080);
  const sigBoxW = 356;
  const sigBoxH = 175;

  const drawSigCard = (
    x: number,
    title: string,
    sub: string,
    name: string,
    img: HTMLImageElement | null
  ) => {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(x, sigY, sigBoxW, sigBoxH);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, sigY, sigBoxW, sigBoxH);

    ctx.fillStyle = '#071942';
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(title, x + 16, sigY + 26);

    if (img) {
      ctx.drawImage(img, x + 18, sigY + 38, sigBoxW - 36, 92);
    } else {
      ctx.fillStyle = '#1e3a8a';
      ctx.font = 'italic 26px Georgia, serif';
      ctx.fillText(name.slice(0, 26), x + 20, sigY + 96);
    }

    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(x + 16, sigY + 136);
    ctx.lineTo(x + sigBoxW - 16, sigY + 136);
    ctx.stroke();

    ctx.fillStyle = '#334155';
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(name.slice(0, 34), x + 16, sigY + 158);
    ctx.fillStyle = '#64748b';
    ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(sub, x + 16, sigY + 171);
  };

  drawSigCard(
    padX,
    lang === 'sw' ? 'SAHIHI YA MMILIKI / MTOA KIFAA' : 'OWNER / ISSUER SIGNATURE',
    lang === 'sw' ? 'Uongozi wa Avalon Investment' : 'Avalon Investment Management',
    asset.ownerSignature.startsWith('data:image') ? 'Owner / Management' : asset.ownerSignature || 'Owner',
    ownerSigImg
  );

  drawSigCard(
    padX + sigBoxW + 30,
    lang === 'sw' ? 'SAHIHI YA MFANYAKAZI / MPOKEAJI' : 'STAFF / RECEIVER SIGNATURE',
    lang === 'sw' ? 'Amethibitisha kupokea kifaa' : 'Confirmed receipt of asset',
    asset.assignedStaffName || 'Staff',
    staffSigImg
  );

  // Official Gold/Navy Seal
  if (sealImg) {
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.drawImage(sealImg, width - padX - 205, sigY - 8, 205, 205);
    ctx.restore();
  }

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '500 15px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(
    `AVALON INVESTMENT · Hati ya Makabidhiano (${asset.barcode})`,
    padX,
    height - 50
  );
  ctx.textAlign = 'right';
  ctx.fillText(
    lang === 'sw' ? 'Nakala Rasmi ya Kumbukumbu / Hard Copy' : 'Official Archive Copy',
    width - padX,
    height - 50
  );
  ctx.textAlign = 'left';

  return canvas;
}

export async function generateBranchAssetCertificatePdf(
  asset: PrintableBranchAsset,
  lang: 'sw' | 'en'
): Promise<{ blob: Blob; fileName: string }> {
  const canvas = await renderCertificateCanvas(asset, lang);
  const jpegBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Imeshindwa kutengeneza PDF.'))),
      'image/jpeg',
      0.92
    );
  });
  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const pdfBlob = buildSinglePageA4PdfBlob(jpegBytes, canvas.width, canvas.height);
  const ref = sanitizeFilePart(`${asset.barcode}-${asset.itemName}`);
  return { blob: pdfBlob, fileName: `AVALON-MAKABIDHIANO-${ref}.pdf` };
}

export async function generateBranchAssetCertificatePng(
  asset: PrintableBranchAsset,
  lang: 'sw' | 'en'
): Promise<{ blob: Blob; fileName: string }> {
  const canvas = await renderCertificateCanvas(asset, lang);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Imeshindwa kutengeneza picha PNG.'))),
      'image/png'
    );
  });
  const ref = sanitizeFilePart(`${asset.barcode}-${asset.itemName}`);
  return { blob, fileName: `AVALON-MAKABIDHIANO-${ref}.png` };
}

export async function generateBranchAssetBarcodeStickerPng(
  asset: PrintableBranchAsset
): Promise<{ blob: Blob; fileName: string }> {
  const width = 760;
  const height = 340;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas haipatikani.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, width - 24, height - 24);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#071942';
  ctx.font = '800 22px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`AVALON ASSET · ${asset.branchName}`.toUpperCase().slice(0, 44), width / 2, 54);

  ctx.fillStyle = '#334155';
  ctx.font = '700 20px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(asset.itemName.slice(0, 42), width / 2, 88);

  drawCode39OnCanvas(ctx, asset.barcode, width / 2, 110, 124, 2.8, 7.0, 2.8);

  ctx.fillStyle = '#0f172a';
  ctx.font = '800 32px "Courier New", monospace';
  ctx.fillText(asset.barcode, width / 2, 272);

  ctx.fillStyle = '#64748b';
  ctx.font = '600 16px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(
    `S/N: ${asset.serialNumber || 'N/A'}  ·  ${asset.assignedStaffName}`,
    width / 2,
    306
  );

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Imeshindwa kutengeneza lebo ya barcode.'))),
      'image/png'
    );
  });
  const ref = sanitizeFilePart(asset.barcode);
  return { blob, fileName: `AVALON-BARCODE-${ref}.png` };
}
