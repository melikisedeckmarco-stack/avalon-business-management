import avalonEagleLogo from '../assets/avalon-eagle.png';
import type { EmploymentContract, EmploymentContractTemplate } from '../contractTypes.ts';
import { renderAvalonSealCanvasImage } from './avalonSeal.ts';
import { formatTzs } from './formatters.ts';

export type ContractMediaFormat = 'PNG' | 'PDF';

export interface GeneratedContractMedia {
  format: ContractMediaFormat;
  mimeType: 'image/png' | 'application/pdf';
  fileName: string;
  base64: string;
  blob: Blob;
  dataUrl: string;
}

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

function wrapTextLines(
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function sanitizeFilePart(raw: string): string {
  return (
    String(raw || 'AVALON-MKATABA')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'AVALON-MKATABA'
  );
}

// Standards-compliant multi-page A4 PDF-1.4 wrapper embedding high-DPI JPEG pages
function buildMultiPagePdfBytes(
  pages: Array<{ jpegBytes: Uint8Array; widthPx: number; heightPx: number }>
): Uint8Array {
  const pageWidthPt = 595; // A4 width in pt
  const pageHeightPt = 842; // A4 height in pt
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
  const endObj = () => {
    pushStr('\nendobj\n');
  };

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
  pushStr(
    `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const out = new Uint8Array(cursor);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function drawDocumentWatermarkBorder(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  contractNumber: string,
  pageNum: number,
  totalPages: number
): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Subtle executive framing border
  ctx.strokeStyle = '#071942';
  ctx.lineWidth = 4;
  ctx.strokeRect(22, 22, width - 44, height - 44);
  ctx.strokeStyle = '#d97706';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(30, 30, width - 60, height - 60);

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '500 16px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(
    `AVALON INVESTMENT · Mkataba Rasmi wa Ajira (${contractNumber})`,
    54,
    height - 46
  );
  ctx.textAlign = 'right';
  ctx.fillText(`Ukurasa ${pageNum} / ${totalPages}`, width - 54, height - 46);
  ctx.textAlign = 'left';
}

export async function renderContractPages(params: {
  contract: EmploymentContract;
  template: EmploymentContractTemplate;
  lang: 'sw' | 'en';
}): Promise<HTMLCanvasElement[]> {
  const { contract, template, lang } = params;
  const width = 1120;
  const pageHeight = 1584; // A4 proportion
  const padX = 64;
  const contentW = width - padX * 2;
  const maxY = pageHeight - 92;

  const [logoImg, sealImg, ownerSigImg, empSigImg] = await Promise.all([
    loadImage(avalonEagleLogo),
    renderAvalonSealCanvasImage({ variant: 'gold_navy', size: 320, rotateDeg: 0, ownerPrivateMark: null }),
    contract.ownerSignatureDataUrl ? loadImage(contract.ownerSignatureDataUrl) : Promise.resolve(null),
    contract.employeeSignatureDataUrl ? loadImage(contract.employeeSignatureDataUrl) : Promise.resolve(null),
  ]);

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('Canvas haipatikani kwenye kifaa hiki.');

  type DrawCommand = {
    height: number;
    render: (ctx: CanvasRenderingContext2D, topY: number) => void;
  };

  const blocks: DrawCommand[] = [];

  // 1. Header Banner Block
  blocks.push({
    height: 158,
    render: (ctx, topY) => {
      ctx.fillStyle = '#071942';
      ctx.fillRect(padX, topY, contentW, 134);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(padX, topY + 128, contentW, 6);

      if (logoImg) {
        ctx.drawImage(logoImg, padX + 20, topY + 20, 88, 88);
      }

      ctx.fillStyle = '#fde68a';
      ctx.font = '800 30px Georgia, "Times New Roman", serif';
      ctx.fillText(template.companyLegalName || 'AVALON INVESTMENT', padX + 126, topY + 46);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 19px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(
        lang === 'sw'
          ? 'MKATABA WA JUMLA WA AJIRA, UAMINIFU NA DHAMANA YA KAZI'
          : 'GENERAL EMPLOYMENT, ACCOUNTABILITY & LOSS INDEMNITY CONTRACT',
        padX + 126,
        topY + 78
      );

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '500 15px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(
        `${template.jurisdictionCity}  ·  Kumb: ${contract.contractNumber}  ·  Tarehe: ${contract.startDate}`,
        padX + 126,
        topY + 108
      );
    },
  });

  // 2. Particulars Schedule Block
  const contractTypeLabel =
    contract.contractType === 'PERMANENT'
      ? lang === 'sw'
        ? 'Ajira ya Kudumu'
        : 'Permanent'
      : contract.contractType === 'FIXED_TERM'
        ? lang === 'sw'
          ? 'Muda Maalum'
          : 'Fixed Term'
        : contract.contractType === 'PROBATION'
          ? lang === 'sw'
            ? 'Kipindi cha Majaribio'
            : 'Probation'
          : lang === 'sw'
            ? 'Kazi / Mradi Maalum'
            : 'Task-Based';

  const scheduleRows: Array<[string, string, string, string]> = [
    [
      lang === 'sw' ? 'MWAJIRI (OWNER)' : 'EMPLOYER (OWNER)',
      `${template.companyLegalName} (${template.employerRepresentativeTitle})`,
      lang === 'sw' ? 'KAZI / BIASHARA / MRADI' : 'VENTURE / PROJECT',
      `${contract.ventureName} (${contract.ventureCategory})`,
    ],
    [
      lang === 'sw' ? 'JINA LA MFANYAKAZI' : 'EMPLOYEE FULL NAME',
      contract.employeeName,
      lang === 'sw' ? 'CHEO / MAJUKUMU' : 'JOB TITLE / ROLE',
      `${contract.jobTitle} · ${contractTypeLabel}`,
    ],
    [
      lang === 'sw' ? 'NAMBA YA NIDA / ID' : 'NATIONAL ID (NIDA)',
      contract.nidaNumber || 'Haijawekwa',
      lang === 'sw' ? 'SIMU YA MFANYAKAZI' : 'EMPLOYEE PHONE',
      contract.employeePhone || '-',
    ],
    [
      lang === 'sw' ? 'MAKAZI HALISI' : 'PHYSICAL ADDRESS',
      contract.physicalAddress || '-',
      lang === 'sw' ? 'MSHAHARA WA MWEZI' : 'MONTHLY SALARY',
      `${formatTzs(contract.monthlySalaryTzs)} / mwezi`,
    ],
    [
      lang === 'sw' ? 'MDHAMINI (GUARANTOR)' : 'GUARANTOR / NEXT OF KIN',
      `${contract.guarantorName || '-'} (${contract.guarantorRelation || 'Mdhamini'})`,
      lang === 'sw' ? 'SIMU & NIDA YA MDHAMINI' : 'GUARANTOR PHONE & ID',
      `${contract.guarantorPhone || '-'}${contract.guarantorNida ? ` · ${contract.guarantorNida}` : ''}`,
    ],
    [
      lang === 'sw' ? 'UKOMO WA MAKATO YA HASARA' : 'LOSS DEDUCTION LIMIT',
      contract.deductionConsent
        ? `${contract.maxMonthlyDeductionPct}% ya mshahara/mwezi (ELRA Cap. 366 s. 28)`
        : 'Haipo',
      lang === 'sw' ? 'MAJARIBIO & NOTISI' : 'PROBATION & NOTICE',
      `${contract.probationMonths} miezi · Notisi siku ${contract.noticeDays}`,
    ],
  ];

  const scheduleH = scheduleRows.length * 58 + 34;
  blocks.push({
    height: scheduleH,
    render: (ctx, topY) => {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(padX, topY, contentW, scheduleH - 16);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(padX, topY, contentW, scheduleH - 16);

      const halfW = contentW / 2;
      scheduleRows.forEach((r, idx) => {
        const ry = topY + idx * 58;
        if (idx > 0) {
          ctx.beginPath();
          ctx.moveTo(padX, ry);
          ctx.lineTo(padX + contentW, ry);
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        // Vertical divider
        ctx.beginPath();
        ctx.moveTo(padX + halfW, ry);
        ctx.lineTo(padX + halfW, ry + 58);
        ctx.strokeStyle = '#e2e8f0';
        ctx.stroke();

        ctx.fillStyle = '#64748b';
        ctx.font = '700 12px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(r[0], padX + 14, ry + 20);
        ctx.fillText(r[2], padX + halfW + 14, ry + 20);

        ctx.fillStyle = '#0f172a';
        ctx.font = '600 16px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(r[1].slice(0, 44), padX + 14, ry + 44);
        ctx.fillText(r[3].slice(0, 44), padX + halfW + 14, ry + 44);
      });
    },
  });

  // 3. Governing Law Intro Box
  const lawIntro =
    lang === 'sw' ? template.governingLawTextSw : template.governingLawTextEn;
  mctx.font = '500 16px "Segoe UI", system-ui, sans-serif';
  const lawLines = wrapTextLines(mctx, lawIntro, contentW - 36);
  const lawH = lawLines.length * 24 + 44;
  blocks.push({
    height: lawH,
    render: (ctx, topY) => {
      ctx.fillStyle = '#fffbeb';
      ctx.fillRect(padX, topY, contentW, lawH - 14);
      ctx.strokeStyle = '#fcd34d';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(padX, topY, contentW, lawH - 14);

      ctx.fillStyle = '#78350f';
      ctx.font = '500 16px "Segoe UI", system-ui, sans-serif';
      lawLines.forEach((line, idx) => {
        ctx.fillText(line, padX + 18, topY + 28 + idx * 24);
      });
    },
  });

  // 4. Individual Clauses
  const clausesToRender = [
    ...contract.clausesSnapshot,
    ...(contract.customTerms.trim()
      ? [
          {
            id: 'custom',
            number: String(contract.clausesSnapshot.length + 1),
            titleSw: 'Masharti Maalum ya Kazi Hii / Mradi Huu',
            titleEn: 'Special Terms for This Specific Assignment',
            bodySw: contract.customTerms.trim(),
            bodyEn: contract.customTerms.trim(),
          },
        ]
      : []),
  ];

  for (const cl of clausesToRender) {
    const title = lang === 'sw' ? cl.titleSw : cl.titleEn;
    const bodyText = lang === 'sw' ? cl.bodySw : cl.bodyEn;
    mctx.font = '400 17px "Segoe UI", system-ui, sans-serif';
    const bodyLines = wrapTextLines(mctx, bodyText, contentW - 12);
    const clauseH = 38 + bodyLines.length * 25 + 22;

    blocks.push({
      height: clauseH,
      render: (ctx, topY) => {
        ctx.fillStyle = '#071942';
        ctx.font = '700 19px Georgia, "Times New Roman", serif';
        ctx.fillText(`KIFUNGU ${cl.number}: ${title}`, padX, topY + 24);

        ctx.fillStyle = '#1e293b';
        ctx.font = '400 17px "Segoe UI", system-ui, sans-serif';
        bodyLines.forEach((line, i) => {
          ctx.fillText(line, padX + 4, topY + 54 + i * 25);
        });
      },
    });
  }

  // 5. Signatures & Official AVALON Seal Block
  const sigBlockH = 330;
  blocks.push({
    height: sigBlockH,
    render: (ctx, topY) => {
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(padX, topY + 10);
      ctx.lineTo(padX + contentW, topY + 10);
      ctx.stroke();

      ctx.fillStyle = '#071942';
      ctx.font = '700 18px Georgia, "Times New Roman", serif';
      ctx.fillText(
        lang === 'sw'
          ? 'UTHIBITISHO WA KISHERIA NA SAHIHI ZA PANDE HUSIKA'
          : 'LEGAL EXECUTION & AUTHORIZED SIGNATURES',
        padX,
        topY + 42
      );

      const boxW = (contentW - 230) / 2;

      // Owner box
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(padX, topY + 62, boxW, 196);
      ctx.strokeStyle = '#cbd5e1';
      ctx.strokeRect(padX, topY + 62, boxW, 196);
      ctx.fillStyle = '#475569';
      ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('SAHIHI YA MWAJIRI (OWNER)', padX + 14, topY + 86);
      if (ownerSigImg) {
        ctx.drawImage(ownerSigImg, padX + 18, topY + 96, boxW - 36, 98);
      }
      ctx.strokeStyle = '#94a3b8';
      ctx.beginPath();
      ctx.moveTo(padX + 14, topY + 206);
      ctx.lineTo(padX + boxW - 14, topY + 206);
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.font = '600 14px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(template.companyLegalName, padX + 14, topY + 228);
      ctx.fillStyle = '#64748b';
      ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(
        contract.ownerSignedAt
          ? `Imesainiwa: ${contract.ownerSignedAt.slice(0, 10)}`
          : 'Inasubiri sahihi ya Owner',
        padX + 14,
        topY + 246
      );

      // Employee box
      const empX = padX + boxW + 24;
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(empX, topY + 62, boxW, 196);
      ctx.strokeStyle = '#cbd5e1';
      ctx.strokeRect(empX, topY + 62, boxW, 196);
      ctx.fillStyle = '#475569';
      ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('SAHIHI YA MFANYAKAZI', empX + 14, topY + 86);
      if (empSigImg) {
        ctx.drawImage(empSigImg, empX + 18, topY + 96, boxW - 36, 98);
      }
      ctx.strokeStyle = '#94a3b8';
      ctx.beginPath();
      ctx.moveTo(empX + 14, topY + 206);
      ctx.lineTo(empX + boxW - 14, topY + 206);
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.font = '600 14px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(contract.employeeName.slice(0, 32), empX + 14, topY + 228);
      ctx.fillStyle = '#64748b';
      ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(
        contract.employeeSignedAt
          ? `Imesainiwa: ${contract.employeeSignedAt.slice(0, 10)}`
          : 'Sahihi ya mkono / kielektroniki',
        empX + 14,
        topY + 246
      );

      // Clean Official AVALON Seal (NO secret Owner code!)
      if (sealImg) {
        ctx.save();
        ctx.globalAlpha = 0.94;
        ctx.drawImage(sealImg, width - padX - 184, topY + 62, 184, 184);
        ctx.restore();
      }

      ctx.fillStyle = '#334155';
      ctx.font = '600 14px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(
        `Mdhamini / Shahidi: ${contract.guarantorName || '____________________'}  ·  Simu: ${contract.guarantorPhone || '____________'}  ·  Sahihi: ___________________`,
        padX,
        topY + 294
      );
    },
  });

  // Paginate blocks onto A4 pages cleanly
  const pageBuckets: Array<Array<{ cmd: DrawCommand; y: number }>> = [[]];
  let cursorY = 64;
  for (const cmd of blocks) {
    if (cursorY + cmd.height > maxY && pageBuckets[pageBuckets.length - 1].length > 0) {
      pageBuckets.push([]);
      cursorY = 64;
    }
    pageBuckets[pageBuckets.length - 1].push({ cmd, y: cursorY });
    cursorY += cmd.height;
  }

  const totalPages = pageBuckets.length;
  return pageBuckets.map((bucket, idx) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = pageHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas haipatikani.');
    drawDocumentWatermarkBorder(
      ctx,
      width,
      pageHeight,
      contract.contractNumber,
      idx + 1,
      totalPages
    );
    for (const item of bucket) {
      item.cmd.render(ctx, item.y);
    }
    return canvas;
  });
}

export async function generateEmploymentContractMedia(params: {
  contract: EmploymentContract;
  template: EmploymentContractTemplate;
  lang: 'sw' | 'en';
  format: ContractMediaFormat;
}): Promise<GeneratedContractMedia> {
  const pages = await renderContractPages(params);
  const safeRef = sanitizeFilePart(
    `${params.contract.contractNumber}-${params.contract.employeeName}`
  );

  if (params.format === 'PNG') {
    // Stack A4 pages vertically into one crisp high-res PNG image for WhatsApp preview
    const totalH = pages.reduce((acc, p) => acc + p.height, 0);
    const width = pages[0]?.width || 1120;
    const combined = document.createElement('canvas');
    combined.width = width;
    combined.height = totalH;
    const ctx = combined.getContext('2d');
    if (!ctx) throw new Error('Canvas haipatikani.');
    let yOff = 0;
    for (const p of pages) {
      ctx.drawImage(p, 0, yOff);
      yOff += p.height;
    }
    const blob = await new Promise<Blob>((resolve, reject) => {
      combined.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('Imeshindwa kutengeneza picha ya mkataba.'));
      }, 'image/png');
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const base64 = bytesToBase64(bytes);
    return {
      format: 'PNG',
      mimeType: 'image/png',
      fileName: `AVALON-MKATABA-${safeRef}.png`,
      base64,
      blob,
      dataUrl: `data:image/png;base64,${base64}`,
    };
  }

  const pdfPages = await Promise.all(
    pages.map(async (p) => {
      const jpegBlob = await new Promise<Blob>((resolve, reject) => {
        p.toBlob(
          (b) => {
            if (b) resolve(b);
            else reject(new Error('Imeshindwa kutengeneza PDF ya mkataba.'));
          },
          'image/jpeg',
          0.91
        );
      });
      return {
        jpegBytes: new Uint8Array(await jpegBlob.arrayBuffer()),
        widthPx: p.width,
        heightPx: p.height,
      };
    })
  );

  const pdfBytes = buildMultiPagePdfBytes(pdfPages);
  const pdfArrayBuffer = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength
  ) as ArrayBuffer;
  const pdfBlob = new Blob([pdfArrayBuffer], { type: 'application/pdf' });
  const base64 = bytesToBase64(pdfBytes);

  return {
    format: 'PDF',
    mimeType: 'application/pdf',
    fileName: `AVALON-MKATABA-${safeRef}.pdf`,
    base64,
    blob: pdfBlob,
    dataUrl: `data:application/pdf;base64,${base64}`,
  };
}
