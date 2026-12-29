import type { JobApplicationRecord } from '../contractTypes.ts';
import {
  AVALON_TEMP_PO_BOX,
  AVALON_TEMP_SLP,
  evaluateJobApplicationReadiness,
  SCREENING_SECTOR_LABELS,
  type ScreeningSectorId,
} from './jobScreening.ts';

const ID_TYPE_LABELS: Record<string, string> = {
  NIDA: 'NIDA (Taifa)',
  VOTER_ID: 'Kitambulisho cha Mpiga Kura',
  DRIVING_LICENSE: 'Leseni ya Udereva',
  PASSPORT: 'Pasipoti',
  ZANZIBAR_ID: 'Zanzibar ID',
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
    canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
  );
  if (!blob) throw new Error('Imeshindwa kutengeneza ukurasa wa PDF.');
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

export async function generateApplicantCvPdfBlob(
  app: JobApplicationRecord,
  lang: 'sw' | 'en' = 'sw'
): Promise<{ blob: Blob; fileName: string }> {
  const W = 1240;
  const H = 1754;
  const pad = 68;
  const innerW = W - pad * 2;
  const readiness = evaluateJobApplicationReadiness(app);
  const applicantImg = await loadImage(app.applicantPhotoDataUrl || '');
  const idImg = await loadImage(app.idPhotoDataUrl || '');

  const pages: Array<{ jpegBytes: Uint8Array; widthPx: number; heightPx: number }> = [];

  const createPage = () => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, W - 48, H - 48);
    return { c, ctx };
  };

  // ================= PAGE 1: EXECUTIVE CV / RESUME =================
  {
    const { c, ctx } = createPage();
    // Header Banner
    ctx.fillStyle = '#071942';
    ctx.fillRect(24, 24, W - 48, 224);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(24, 242, W - 48, 8);

    // Applicant Passport Photo
    const px = W - pad - 150;
    const py = 54;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px - 4, py - 4, 158, 168);
    if (applicantImg) {
      ctx.drawImage(applicantImg, px, py, 150, 160);
    } else {
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(px, py, 150, 160);
      ctx.fillStyle = '#475569';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText('NO PHOTO', px + 24, py + 88);
    }

    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(
      `AVALON INVESTMENT · ${AVALON_TEMP_SLP} (${AVALON_TEMP_PO_BOX}) · CV / WASIFU`,
      pad,
      74
    );

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText(app.fullName.toUpperCase().slice(0, 32), pad, 130);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 24px sans-serif';
    ctx.fillText(
      `${app.positionApplied}  ·  ${app.preferredLocation || 'Tanzania'}`,
      pad,
      172
    );

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '19px sans-serif';
    ctx.fillText(
      `${app.phone}${app.email ? `  ·  ${app.email}` : ''}  ·  Ref: ${app.referenceCode}`,
      pad,
      212
    );

    let y = 295;

    // Readiness Strip
    ctx.fillStyle =
      readiness.verdict === 'STRONG'
        ? '#ecfdf5'
        : readiness.verdict === 'REVIEW'
          ? '#fffbeb'
          : '#fff1f2';
    ctx.strokeStyle =
      readiness.verdict === 'STRONG'
        ? '#6ee7b7'
        : readiness.verdict === 'REVIEW'
          ? '#fcd34d'
          : '#fda4af';
    ctx.lineWidth = 2;
    ctx.fillRect(pad, y, innerW, 88);
    ctx.strokeRect(pad, y, innerW, 88);

    ctx.fillStyle =
      readiness.verdict === 'STRONG'
        ? '#047857'
        : readiness.verdict === 'REVIEW'
          ? '#b45309'
          : '#be123c';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(
      `${lang === 'sw' ? 'TATHMINI YA MFUMO' : 'READINESS CHECK'}: ${readiness.score}% — ${lang === 'sw' ? readiness.labelSw : readiness.labelEn}`,
      pad + 22,
      y + 38
    );
    ctx.fillStyle = '#334155';
    ctx.font = '18px sans-serif';
    ctx.fillText(
      (lang === 'sw' ? readiness.summarySw : readiness.summaryEn).slice(0, 96),
      pad + 22,
      y + 68
    );
    y += 120;

    const drawSectionHeading = (title: string) => {
      ctx.fillStyle = '#071942';
      ctx.font = 'bold 23px sans-serif';
      ctx.fillText(title, pad, y);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(pad, y + 10);
      ctx.lineTo(pad + 220, y + 10);
      ctx.stroke();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pad + 220, y + 10);
      ctx.lineTo(W - pad, y + 10);
      ctx.stroke();
      y += 40;
    };

    // Personal Details & Address
    drawSectionHeading(lang === 'sw' ? '1. TAARIFA BINAFSI & MAKAZI' : '1. PERSONAL PROFILE & ADDRESS');
    const infoRows = [
      [lang === 'sw' ? 'Majina Kamili' : 'Full Name', app.fullName],
      [lang === 'sw' ? 'Namba ya Simu' : 'Phone', app.phone],
      [lang === 'sw' ? 'Mkoa / Wilaya / Kata' : 'Location', [app.regionDistrict, app.wardStreet].filter(Boolean).join(' · ') || '-'],
      [lang === 'sw' ? 'Anwani Halisi' : 'Address', app.physicalAddress || '-'],
      [lang === 'sw' ? 'Elimu' : 'Education', app.educationLevel || '-'],
      [lang === 'sw' ? 'Tarehe ya Kuzaliwa / Jinsia' : 'DOB / Gender', `${app.dateOfBirth || '-'} · ${app.gender === 'FEMALE' ? 'Mwanamke' : app.gender === 'MALE' ? 'Mwanaume' : '-'}`],
    ];
    ctx.font = '20px sans-serif';
    for (let i = 0; i < infoRows.length; i += 2) {
      const left = infoRows[i];
      const right = infoRows[i + 1];
      ctx.fillStyle = '#64748b';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(left[0].toUpperCase(), pad, y);
      if (right) ctx.fillText(right[0].toUpperCase(), pad + innerW / 2 + 16, y);
      y += 26;
      ctx.fillStyle = '#0f172a';
      ctx.font = '600 20px sans-serif';
      ctx.fillText(left[1].slice(0, 42), pad, y);
      if (right) ctx.fillText(right[1].slice(0, 42), pad + innerW / 2 + 16, y);
      y += 38;
    }

    y += 12;
    drawSectionHeading(lang === 'sw' ? '2. UJUZI & UZOEFU WA KAZI' : '2. SKILLS & WORK EXPERIENCE');
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(lang === 'sw' ? 'Ujuzi Muhimu:' : 'Core Skills:', pad, y);
    y += 26;
    ctx.font = '19px sans-serif';
    ctx.fillStyle = '#1e293b';
    for (const line of wrapLines(ctx, app.skillsSummary || '-', innerW).slice(0, 5)) {
      ctx.fillText(line, pad, y);
      y += 27;
    }
    y += 12;
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(lang === 'sw' ? 'Uzoefu wa Awali:' : 'Experience:', pad, y);
    y += 26;
    ctx.font = '19px sans-serif';
    ctx.fillStyle = '#1e293b';
    for (const line of wrapLines(ctx, app.experienceSummary || (lang === 'sw' ? 'Hakuna uzoefu uliotajwa.' : 'No prior experience listed.'), innerW).slice(0, 5)) {
      ctx.fillText(line, pad, y);
      y += 27;
    }

    y += 20;
    // Formal ID & Guarantor Card
    drawSectionHeading(lang === 'sw' ? '3. KITAMBULISHO RASMI & MDHAMINI' : '3. OFFICIAL ID & GUARANTOR');
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.fillRect(pad, y, innerW, 185);
    ctx.strokeRect(pad, y, innerW, 185);

    ctx.fillStyle = '#071942';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(lang === 'sw' ? 'KITAMBULISHO CHA MWOMBAJI' : 'APPLICANT ID', pad + 20, y + 32);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(ID_TYPE_LABELS[app.idType] || app.idType, pad + 20, y + 64);
    ctx.font = '19px monospace';
    ctx.fillText(app.idNumber, pad + 20, y + 96);
    if (idImg) {
      ctx.drawImage(idImg, pad + 20, y + 110, 118, 62);
    }

    const gx = pad + innerW / 2 + 12;
    ctx.fillStyle = '#071942';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(lang === 'sw' ? 'MDHAMINI (GUARANTOR)' : 'GUARANTOR', gx, y + 32);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(app.guarantorName, gx, y + 64);
    ctx.font = '19px monospace';
    ctx.fillText(app.guarantorPhone, gx, y + 96);
    ctx.font = '18px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText(
      `${app.guarantorRelationship}${app.guarantorOccupation ? ` · ${app.guarantorOccupation}` : ''}`,
      gx,
      y + 128
    );
    ctx.fillText(
      (app.guarantorAddress || '-').slice(0, 44),
      gx,
      y + 158
    );
    y += 225;

    // Barua ya Maombi (P.O. Box 0)
    drawSectionHeading(
      lang === 'sw'
        ? `4. BARUA YA MAOMBI (${AVALON_TEMP_SLP})`
        : `4. APPLICATION LETTER (${AVALON_TEMP_PO_BOX})`
    );
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(
      `KWA: Mkurugenzi / Mmiliki, AVALON INVESTMENT, ${AVALON_TEMP_SLP} (${AVALON_TEMP_PO_BOX})`,
      pad,
      y
    );
    y += 28;
    ctx.fillText(
      app.applicationLetterSubject || `YAH: MAOMBI YA KAZI YA ${app.positionApplied.toUpperCase()}`,
      pad,
      y
    );
    y += 32;
    ctx.font = '18px sans-serif';
    ctx.fillStyle = '#1e293b';
    const letterLines = wrapLines(
      ctx,
      app.applicationLetterBody || app.motivationNote || '-',
      innerW
    );
    const maxP1Lines = Math.floor((H - 80 - y) / 25);
    for (const line of letterLines.slice(0, maxP1Lines)) {
      ctx.fillText(line, pad, y);
      y += 25;
    }

    ctx.fillStyle = '#64748b';
    ctx.font = '15px sans-serif';
    ctx.fillText(
      `AVALON INVESTMENT · ${AVALON_TEMP_PO_BOX} · Ukurasa 1/2 · ${app.referenceCode}`,
      pad,
      H - 42
    );

    pages.push({
      jpegBytes: await canvasToJpegBytes(c),
      widthPx: W,
      heightPx: H,
    });
  }

  // ================= PAGE 2: BUSINESS UNDERSTANDING Q&A =================
  {
    const { c, ctx } = createPage();
    ctx.fillStyle = '#071942';
    ctx.fillRect(24, 24, W - 48, 120);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(24, 140, W - 48, 6);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(
      `AVALON INVESTMENT · ${lang === 'sw' ? 'TATHMINI YA UELEWA WA BIASHARA' : 'BUSINESS SCREENING Q&A'}`,
      pad,
      70
    );
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px sans-serif';
    const sectorLabel =
      SCREENING_SECTOR_LABELS[(app.screeningSector as ScreeningSectorId) || 'GENERAL']?.sw ||
      app.positionApplied;
    ctx.fillText(`${app.fullName} — ${sectorLabel}`, pad, 114);

    let y = 195;
    const answers = Array.isArray(app.screeningAnswers) ? app.screeningAnswers : [];
    if (answers.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = '21px sans-serif';
      ctx.fillText(
        lang === 'sw'
          ? 'Ombi hili halikuwa na majibu ya maswali ya udadisi.'
          : 'No screening Q&A attached to this application.',
        pad,
        y
      );
      y += 40;
    } else {
      answers.forEach((ans, idx) => {
        if (y > H - 240) return;
        const qText = lang === 'sw' ? ans.questionSw : ans.questionEn || ans.questionSw;
        const qLines = wrapLines(ctx, `${idx + 1}. ${qText}`, innerW - 36);
        const aLines = wrapLines(ctx, ans.answer || '-', innerW - 36).slice(0, 8);
        const boxH = Math.max(92, 26 + qLines.length * 24 + 14 + aLines.length * 24 + 18);

        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.5;
        ctx.fillRect(pad, y, innerW, boxH);
        ctx.strokeRect(pad, y, innerW, boxH);

        let cy = y + 30;
        ctx.fillStyle = '#071942';
        ctx.font = 'bold 18px sans-serif';
        for (const ql of qLines) {
          ctx.fillText(ql, pad + 18, cy);
          cy += 24;
        }
        cy += 8;
        ctx.fillStyle = '#1e293b';
        ctx.font = '18px sans-serif';
        for (const al of aLines) {
          ctx.fillText(al, pad + 18, cy);
          cy += 24;
        }
        y += boxH + 18;
      });
    }

    // Score Breakdown Checklist
    if (y < H - 280) {
      y += 14;
      ctx.fillStyle = '#071942';
      ctx.font = 'bold 21px sans-serif';
      ctx.fillText(
        lang === 'sw' ? 'MUHTASARI WA ALAMA ZA TATHMINI' : 'READINESS BREAKDOWN',
        pad,
        y
      );
      y += 32;
      for (const item of readiness.items) {
        ctx.fillStyle = item.ok ? '#047857' : '#b45309';
        ctx.font = 'bold 18px sans-serif';
        ctx.fillText(`${item.earned}/${item.max}`, pad, y);
        ctx.fillStyle = '#0f172a';
        ctx.fillText(lang === 'sw' ? item.labelSw : item.labelEn, pad + 88, y);
        ctx.fillStyle = '#64748b';
        ctx.font = '17px sans-serif';
        ctx.fillText(lang === 'sw' ? item.detailSw : item.detailEn, pad + 440, y);
        y += 30;
      }
    }

    ctx.fillStyle = '#64748b';
    ctx.font = '15px sans-serif';
    ctx.fillText(
      `AVALON INVESTMENT · ${AVALON_TEMP_PO_BOX} · Ukurasa 2/2 · ${app.referenceCode}`,
      pad,
      H - 42
    );

    pages.push({
      jpegBytes: await canvasToJpegBytes(c),
      widthPx: W,
      heightPx: H,
    });
  }

  const pdfBytes = buildMultiPagePdfBytes(pages);
  const blob = new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
  const safeName =
    app.fullName.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) ||
    'Mwombaji';
  return {
    blob,
    fileName: `AVALON-CV-${safeName}-${app.referenceCode}.pdf`,
  };
}
