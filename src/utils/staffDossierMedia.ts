import type { EmploymentContract } from '../contractTypes.ts';
import type { UserAccount } from '../types.ts';
import { formatTzs } from './formatters.ts';
import { AVALON_TEMP_SLP } from './jobScreening.ts';
import { triggerDownloadBlob } from './receiptMedia.ts';

export interface StaffKycDossierInput {
  fullName: string;
  roleOrTitle: string;
  branchOrVenture: string;
  phone?: string;
  email?: string;
  username?: string;
  dob?: string;
  idType?: string;
  idNumber?: string;
  region?: string;
  address?: string;
  avatarUrl?: string;
  idPhotoUrl?: string;
  certificatePhotoUrl?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  guarantorRelation?: string;
  guarantorAddress?: string;
  guarantorIdNumber?: string;
  contract?: EmploymentContract | null;
}

const ID_TYPE_LABELS: Record<string, string> = {
  NIDA: 'NIDA (Taifa)',
  VOTER_ID: 'Kitambulisho cha Mpiga Kura',
  DRIVING_LICENSE: 'Leseni ya Udereva',
  PASSPORT: 'Pasipoti',
  ZANZIBAR_ID: 'Zanzibar ID',
};

function loadImage(src?: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = String(text || '').split(/\r?\n/);
  const out: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let cur = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${cur} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        cur = candidate;
      } else {
        out.push(cur);
        cur = words[i];
      }
    }
    out.push(cur);
  }
  return out;
}

function buildMultiPagePdfBytes(
  pages: Array<{ jpegBytes: Uint8Array; widthPx: number; heightPx: number }>
): Uint8Array {
  const pageWidthPt = 595;
  const pageHeightPt = 842;
  const marginPt = 14;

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

  const pageObjIds = pages.map((_, idx) => 3 + idx * 3);
  beginObj(2);
  pushStr(
    `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  );
  endObj();

  pages.forEach((p, idx) => {
    const pageObjId = 3 + idx * 3;
    const imgObjId = pageObjId + 1;
    const contentObjId = pageObjId + 2;

    const maxDrawW = pageWidthPt - marginPt * 2;
    const maxDrawH = pageHeightPt - marginPt * 2;
    const ratio = p.heightPx / p.widthPx;
    let drawW = maxDrawW;
    let drawH = drawW * ratio;
    if (drawH > maxDrawH) {
      drawH = maxDrawH;
      drawW = drawH / ratio;
    }
    const offsetX = (pageWidthPt - drawW) / 2;
    const offsetY = pageHeightPt - marginPt - drawH;

    beginObj(pageObjId);
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt} ${pageHeightPt}] /Resources << /XObject << /Im${idx} ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>`
    );
    endObj();

    beginObj(imgObjId);
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${p.widthPx} /Height ${p.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(p.jpegBytes);
    pushStr('\nendstream');
    endObj();

    const stream = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${offsetX.toFixed(2)} ${offsetY.toFixed(2)} cm\n/Im${idx} Do\nQ\n`;
    beginObj(contentObjId);
    pushStr(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
    endObj();
  });

  const totalObjs = 2 + pages.length * 3;
  const xrefOffset = cursor;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= totalObjs; id += 1) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(cursor);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
  );
  if (!blob) throw new Error('Imeshindwa kutengeneza Faili la PDF.');
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

function drawSectionHeader(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  title: string
): number {
  ctx.fillStyle = '#071942';
  ctx.fillRect(x, y, width, 34);
  ctx.fillStyle = '#facc15';
  ctx.font = '700 16px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
  ctx.fillText(title, x + 14, y + 23);
  return y + 44;
}

function drawKeyValRow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  labelWidth: number,
  valueWidth: number,
  label: string,
  value: string
): number {
  ctx.fillStyle = '#475569';
  ctx.font = '600 15px Inter, system-ui, sans-serif';
  ctx.fillText(label, x, y);

  ctx.fillStyle = '#0f172a';
  ctx.font = '500 15px Inter, system-ui, sans-serif';
  const lines = wrapLines(ctx, value || '-', valueWidth);
  let curY = y;
  for (const ln of lines) {
    ctx.fillText(ln, x + labelWidth, curY);
    curY += 21;
  }
  return curY + 6;
}

function drawImageContain(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  const ratio = Math.min(boxW / img.width, boxH / img.height);
  const drawW = img.width * ratio;
  const drawH = img.height * ratio;
  const dx = boxX + (boxW - drawW) / 2;
  const dy = boxY + (boxH - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

export function buildDossierFromStaff(
  staff: UserAccount,
  linkedContract?: EmploymentContract | null
): StaffKycDossierInput {
  return {
    fullName: staff.name,
    roleOrTitle: `${staff.title || staff.role} (${staff.role})`,
    branchOrVenture: staff.businessName
      ? `${staff.businessName}${staff.branchName ? ` · ${staff.branchName}` : ''}`
      : staff.branchName || 'AVALON',
    phone: staff.phone,
    email: staff.email,
    username: staff.username,
    dob: staff.dob,
    idType: staff.idType || (linkedContract?.nidaNumber ? 'NIDA' : undefined),
    idNumber: staff.idNumber || linkedContract?.nidaNumber,
    region: staff.region,
    address: staff.address || linkedContract?.physicalAddress,
    avatarUrl: staff.avatarUrl,
    idPhotoUrl: staff.idPhotoUrl,
    certificatePhotoUrl: staff.certificatePhotoUrl,
    guarantorName: staff.guarantorName || linkedContract?.guarantorName,
    guarantorPhone: staff.guarantorPhone || linkedContract?.guarantorPhone,
    guarantorRelation: staff.guarantorRelation || linkedContract?.guarantorRelation,
    guarantorAddress: staff.guarantorAddress,
    guarantorIdNumber: staff.guarantorIdNumber || linkedContract?.guarantorNida,
    contract: linkedContract || null,
  };
}

export async function generateStaffKycDossierPdfBlob(
  input: StaffKycDossierInput
): Promise<Blob> {
  const [avatarImg, idImg, certImg] = await Promise.all([
    loadImage(input.avatarUrl),
    loadImage(input.idPhotoUrl),
    loadImage(input.certificatePhotoUrl),
  ]);

  const W = 1240;
  const H = 1754;
  const pad = 64;
  const pages: Array<{ jpegBytes: Uint8Array; widthPx: number; heightPx: number }> = [];

  // PAGE 1: Official Profile, KYC Particulars, Guarantor & Employment Contract
  const c1 = document.createElement('canvas');
  c1.width = W;
  c1.height = H;
  const ctx = c1.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Header Banner
  ctx.fillStyle = '#071942';
  ctx.fillRect(0, 0, W, 210);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 210, W, 6);

  ctx.fillStyle = '#facc15';
  ctx.font = '700 15px "JetBrains Mono", monospace';
  ctx.fillText(`AVALON INVESTMENT · ${AVALON_TEMP_SLP.toUpperCase()} · FAILI LA UWAJIBIKAJI (KYC)`, pad, 56);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 34px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
  ctx.fillText(input.fullName.toUpperCase(), pad, 108);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 19px Inter, system-ui, sans-serif';
  ctx.fillText(`${input.roleOrTitle}  ·  ${input.branchOrVenture}`, pad, 142);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 14px "JetBrains Mono", monospace';
  ctx.fillText(
    `Imetolewa: ${new Date().toISOString().slice(0, 10)} · Nyaraka ya Siri ya Mwajiri (Accountability Dossier)`,
    pad,
    176
  );

  // Passport Photo Box on Top Right
  const photoW = 150;
  const photoH = 166;
  const photoX = W - pad - photoW;
  const photoY = 22;
  ctx.fillStyle = '#0f295f';
  ctx.fillRect(photoX, photoY, photoW, photoH);
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 3;
  ctx.strokeRect(photoX, photoY, photoW, photoH);
  if (avatarImg) {
    drawImageContain(ctx, avatarImg, photoX + 3, photoY + 3, photoW - 6, photoH - 6);
  } else {
    ctx.fillStyle = '#facc15';
    ctx.font = '800 42px Inter, system-ui, sans-serif';
    const initials = input.fullName
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0] || '')
      .join('')
      .toUpperCase();
    ctx.fillText(initials || 'AV', photoX + 44, photoY + 98);
  }

  let y = 250;
  const contentW = W - pad * 2;
  const labelW = 290;
  const valW = contentW - labelW - 10;

  // Section 1: Identity & Contact
  y = drawSectionHeader(ctx, pad, y, contentW, '1. TAARIFA BINAFSI NA UTAMBULISHO RASMI (KYC)');
  y = drawKeyValRow(ctx, pad + 8, y + 10, labelW, valW, 'Jina Kamili:', input.fullName);
  y = drawKeyValRow(ctx, pad + 8, y, labelW, valW, 'Cheo & Kazi:', input.roleOrTitle);
  y = drawKeyValRow(ctx, pad + 8, y, labelW, valW, 'Tawi / Biashara:', input.branchOrVenture);
  y = drawKeyValRow(ctx, pad + 8, y, labelW, valW, 'Namba ya Simu:', input.phone || '-');
  y = drawKeyValRow(
    ctx,
    pad + 8,
    y,
    labelW,
    valW,
    'Barua Pepe / Username:',
    [input.email, input.username ? `@${input.username}` : ''].filter(Boolean).join(' · ') || '-'
  );
  y = drawKeyValRow(ctx, pad + 8, y, labelW, valW, 'Tarehe ya Kuzaliwa:', input.dob || '-');
  y = drawKeyValRow(
    ctx,
    pad + 8,
    y,
    labelW,
    valW,
    'Aina & Namba ya Kitambulisho:',
    input.idNumber
      ? `${ID_TYPE_LABELS[input.idType || 'NIDA'] || input.idType || 'ID'} — ${input.idNumber}`
      : 'Bado haijawekwa'
  );
  y = drawKeyValRow(ctx, pad + 8, y, labelW, valW, 'Mkoa / Wilaya:', input.region || '-');
  y = drawKeyValRow(ctx, pad + 8, y, labelW, valW, 'Makazi Halisi / Mtaa:', input.address || '-');

  y += 14;
  // Section 2: Guarantor Verification
  y = drawSectionHeader(ctx, pad, y, contentW, '2. TAARIFA ZA MDHAMINI WA KISHERIA (GUARANTOR)');
  ctx.fillStyle = '#fffbeb';
  ctx.fillRect(pad, y - 6, contentW, 178);
  ctx.strokeStyle = '#fcd34d';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(pad, y - 6, contentW, 178);

  let gy = y + 20;
  gy = drawKeyValRow(
    ctx,
    pad + 14,
    gy,
    labelW,
    valW - 14,
    'Jina la Mdhamini:',
    input.guarantorName || 'Hajawekwa'
  );
  gy = drawKeyValRow(
    ctx,
    pad + 14,
    gy,
    labelW,
    valW - 14,
    'Simu ya Mdhamini:',
    input.guarantorPhone || '-'
  );
  gy = drawKeyValRow(
    ctx,
    pad + 14,
    gy,
    labelW,
    valW - 14,
    'Uhusiano na Mfanyakazi:',
    input.guarantorRelation || '-'
  );
  gy = drawKeyValRow(
    ctx,
    pad + 14,
    gy,
    labelW,
    valW - 14,
    'Kitambulisho cha Mdhamini:',
    input.guarantorIdNumber || '-'
  );
  gy = drawKeyValRow(
    ctx,
    pad + 14,
    gy,
    labelW,
    valW - 14,
    'Makazi ya Mdhamini:',
    input.guarantorAddress || '-'
  );

  y = gy + 24;
  // Section 3: Employment Contract & Attached Proof Checklist
  y = drawSectionHeader(ctx, pad, y, contentW, '3. MKATABA WA AJIRA & NYARAKA ZILIZOPAKIWA');
  if (input.contract) {
    y = drawKeyValRow(
      ctx,
      pad + 8,
      y + 10,
      labelW,
      valW,
      'Namba & Hali ya Mkataba:',
      `${input.contract.contractNumber} (${input.contract.status})`
    );
    y = drawKeyValRow(
      ctx,
      pad + 8,
      y,
      labelW,
      valW,
      'Tarehe ya Kuanza & Aina:',
      `${input.contract.startDate} · ${input.contract.contractType}`
    );
    y = drawKeyValRow(
      ctx,
      pad + 8,
      y,
      labelW,
      valW,
      'Mshahara & Ukomo wa Makato:',
      `${formatTzs(input.contract.monthlySalaryTzs)} / mwezi · Makato ya fidia max ${input.contract.maxMonthlyDeductionPct}%`
    );
    y = drawKeyValRow(
      ctx,
      pad + 8,
      y,
      labelW,
      valW,
      'Hali ya Sahihi:',
      `Mwajiri: ${input.contract.ownerSignatureDataUrl ? 'Imesainiwa' : 'Bado'} · Mfanyakazi: ${
        input.contract.employeeSignatureDataUrl ? 'Amesaini' : 'Bado'
      }`
    );
  } else {
    y = drawKeyValRow(
      ctx,
      pad + 8,
      y + 10,
      labelW,
      valW,
      'Mkataba wa Ajira:',
      'Hakuna mkataba uliounganishwa bado (Fungua sehemu ya Mikataba ya Ajira kuunganisha).'
    );
  }

  y = drawKeyValRow(
    ctx,
    pad + 8,
    y,
    labelW,
    valW,
    'Viambatanisho vya Picha:',
    [
      `Passport Size: ${avatarImg ? 'IPO' : 'HAIPO'}`,
      `Kitambulisho (ID): ${idImg ? 'IPO' : 'HAIPO'}`,
      `Cheti (DLDM / Elimu): ${certImg ? 'IPO' : 'HAIPO'}`,
    ].join('  ·  ')
  );

  // Footer Page 1
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, H - 72);
  ctx.lineTo(W - pad, H - 72);
  ctx.stroke();
  ctx.fillStyle = '#64748b';
  ctx.font = '500 13px Inter, system-ui, sans-serif';
  ctx.fillText(
    'AVALON INVESTMENT — Nyaraka hii ni mali halali ya mwajiri kwa uthibitisho wa uwajibikaji, mali ya tawi na sheria za kazi Tanzania.',
    pad,
    H - 44
  );
  ctx.fillText(idImg || certImg ? 'Ukurasa 1 / 2' : 'Ukurasa 1 / 1', W - pad - 96, H - 44);

  pages.push({ jpegBytes: await canvasToJpegBytes(c1), widthPx: W, heightPx: H });

  // PAGE 2: Embedded High-Res ID Card & Certificate Scans (if attached)
  if (idImg || certImg) {
    const c2 = document.createElement('canvas');
    c2.width = W;
    c2.height = H;
    const ctx2 = c2.getContext('2d')!;
    ctx2.fillStyle = '#ffffff';
    ctx2.fillRect(0, 0, W, H);

    ctx2.fillStyle = '#071942';
    ctx2.fillRect(0, 0, W, 110);
    ctx2.fillStyle = '#facc15';
    ctx2.fillRect(0, 110, W, 5);

    ctx2.fillStyle = '#facc15';
    ctx2.font = '700 14px "JetBrains Mono", monospace';
    ctx2.fillText('AVALON INVESTMENT · VIAMBATANISHO VYA NYARAKA (OFFICIAL ATTACHMENTS)', pad, 44);
    ctx2.fillStyle = '#ffffff';
    ctx2.font = '800 26px Inter, system-ui, sans-serif';
    ctx2.fillText(`${input.fullName} — ${input.idNumber || input.phone || ''}`, pad, 84);

    let y2 = 150;
    const cardW = W - pad * 2;
    const cardH = 660;

    if (idImg) {
      y2 = drawSectionHeader(
        ctx2,
        pad,
        y2,
        cardW,
        `PICHA YA KITAMBULISHO (${ID_TYPE_LABELS[input.idType || ''] || input.idType || 'ID'} · ${
          input.idNumber || '-'
        })`
      );
      ctx2.fillStyle = '#f8fafc';
      ctx2.fillRect(pad, y2, cardW, cardH);
      ctx2.strokeStyle = '#cbd5e1';
      ctx2.lineWidth = 2;
      ctx2.strokeRect(pad, y2, cardW, cardH);
      drawImageContain(ctx2, idImg, pad + 18, y2 + 18, cardW - 36, cardH - 36);
      y2 += cardH + 34;
    }

    if (certImg) {
      y2 = drawSectionHeader(ctx2, pad, y2, cardW, 'PICHA YA CHETI CHA UJUZI / ELIMU / DLDM');
      const remH = Math.min(cardH, H - y2 - 90);
      ctx2.fillStyle = '#f8fafc';
      ctx2.fillRect(pad, y2, cardW, remH);
      ctx2.strokeStyle = '#cbd5e1';
      ctx2.lineWidth = 2;
      ctx2.strokeRect(pad, y2, cardW, remH);
      drawImageContain(ctx2, certImg, pad + 18, y2 + 18, cardW - 36, remH - 36);
    }

    ctx2.strokeStyle = '#cbd5e1';
    ctx2.lineWidth = 1;
    ctx2.beginPath();
    ctx2.moveTo(pad, H - 72);
    ctx2.lineTo(W - pad, H - 72);
    ctx2.stroke();
    ctx2.fillStyle = '#64748b';
    ctx2.font = '500 13px Inter, system-ui, sans-serif';
    ctx2.fillText('AVALON INVESTMENT — Viambatanisho Halisi vya Mfanyakazi.', pad, H - 44);
    ctx2.fillText('Ukurasa 2 / 2', W - pad - 96, H - 44);

    pages.push({ jpegBytes: await canvasToJpegBytes(c2), widthPx: W, heightPx: H });
  }

  const pdfBytes = buildMultiPagePdfBytes(pages);
  return new Blob([pdfBytes.slice().buffer], { type: 'application/pdf' });
}

export async function downloadStaffKycDossierPdf(
  input: StaffKycDossierInput
): Promise<void> {
  const blob = await generateStaffKycDossierPdfBlob(input);
  const safeName = (input.fullName || 'staff')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  triggerDownloadBlob(blob, `AVALON-KYC-${safeName || 'mfanyakazi'}.pdf`);
}
