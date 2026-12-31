export interface HotspotKitItem {
  code: string;
  nameSw: string;
  nameEn: string;
  roleSw: string;
  roleEn: string;
  minTzs: number;
  maxTzs: number;
  noteSw: string;
  noteEn: string;
  required: boolean;
}

export interface HotspotBudgetSummaryRow {
  titleSw: string;
  titleEn: string;
  descSw: string;
  descEn: string;
  minTotalTzs: number;
  maxTotalTzs: number;
}

export const HOTSPOT_SITE_KIT_ITEMS: HotspotKitItem[] = [
  {
    code: '01',
    nameSw: 'Kifurushi cha Intaneti (Router ya Laini Unlimited - 100k/mwezi)',
    nameEn: 'Internet Package (4G/5G SIM Router Unlimited - 100k/mo)',
    roleSw: 'Chanzo cha intaneti. Kama tayari una router ya laini, unalipia kifurushi tu.',
    roleEn: 'Internet uplink. If you already own the SIM router, pay only monthly plan.',
    minTzs: 100_000,
    maxTzs: 100_000,
    noteSw: 'Router mpya kama huna: TZS 120,000 - 180,000 | Fiber/Starlink ikiwepo ni bora zaidi.',
    noteEn: 'New SIM router if missing: TZS 120,000 - 180,000 | Fiber/Starlink optional upgrade.',
    required: true,
  },
  {
    code: '02',
    nameSw: 'MikroTik Router (hEX RB750Gr3 au hAP ac2)',
    nameEn: 'MikroTik Router (hEX RB750Gr3 or hAP ac2)',
    roleSw: 'Ubongo wa Avalon: kusoma vocha, kudhibiti spidi (FUP) na kukata muda ukimalizika.',
    roleEn: 'Avalon controller brain: voucher auth, speed limits (FUP) and auto-expiry cutoff.',
    minTzs: 165_000,
    maxTzs: 230_000,
    noteSw: 'Bajeti ndogo (wateja 15-30 chumbani): MikroTik hAP lite ni TZS 75,000 - 95,000.',
    noteEn: 'Compact budget (15-30 indoor users): MikroTik hAP lite is TZS 75,000 - 95,000.',
    required: true,
  },
  {
    code: '03',
    nameSw: 'Access Point (TP-Link EAP110-Outdoor / EAP225-Outdoor)',
    nameEn: 'Wi-Fi Access Point (TP-Link EAP110-Outdoor / EAP225-Outdoor)',
    roleSw: 'Inarusha mawimbi ya Wi-Fi mbali (mita 100-200+ nje/mtaani) bila kukwama.',
    roleEn: 'Broadcasts strong outdoor Wi-Fi signal (100-200m+ radius) to mobile clients.',
    minTzs: 155_000,
    maxTzs: 290_000,
    noteSw: 'Kwa ndani ya duka/ukumbi pekee: EAP110 Indoor ni TZS 95,000 - 125,000.',
    noteEn: 'Indoor shop/cafe only: EAP110 Indoor is TZS 95,000 - 125,000.',
    required: true,
  },
  {
    code: '04',
    nameSw: 'Waya wa Network (CAT6 Ethernet 20-30m + RJ45 Clips + Extension)',
    nameEn: 'Network Cabling (CAT6 Ethernet 20-30m + RJ45 Clips + Power Strip)',
    roleSw: 'Kuunganisha Modem/Router ya laini -> MikroTik -> Access Point na umeme.',
    roleEn: 'Connects SIM Router -> MikroTik -> Access Point plus clean power.',
    minTzs: 35_000,
    maxTzs: 65_000,
    noteSw: 'Hakikisha unaunganisha kwa waya wa CAT6 (sio Wi-Fi repeater) ili kasi isishuke.',
    noteEn: 'Always wire via CAT6 cable (avoid wireless repeaters) for full speed stability.',
    required: true,
  },
  {
    code: '05',
    nameSw: 'Mini UPS (12V / PoE Router Backup Battery) - Hiari',
    nameEn: 'Mini UPS (12V / PoE Backup Battery) - Optional Recommended',
    roleSw: 'Inashikilia umeme masaa 4-8 endapo TANESCO itakata ghafla mteja akiwa hewani.',
    roleEn: 'Keeps router + AP running 4-8 hours during sudden power cuts.',
    minTzs: 65_000,
    maxTzs: 95_000,
    noteSw: 'Hiari mwanzoni, ila inazuia wateja kulalamika umeme ukikatika.',
    noteEn: 'Optional at launch, prevents customer complaints during blackouts.',
    required: false,
  },
];

export const HOTSPOT_BUDGET_SCENARIOS: HotspotBudgetSummaryRow[] = [
  {
    titleSw: 'MPANGO A: Tayari Una Router ya Laini 100k (Site ya Nje / Mtaa)',
    titleEn: 'OPTION A: Already Own 100k SIM Router (Outdoor / Street Coverage)',
    descSw: 'MikroTik hEX/hAP ac2 + Outdoor AP + Waya + Bando la mwezi wa kwanza 100k (bila UPS).',
    descEn: 'MikroTik hEX/hAP ac2 + Outdoor AP + CAT6 Cables + 1st Month 100k Plan (no UPS).',
    minTotalTzs: 455_000,
    maxTotalTzs: 685_000,
  },
  {
    titleSw: 'MPANGO B: Huna Kifaa Chochote (Unanunua Router ya Laini + Vyote Vipya)',
    titleEn: 'OPTION B: Starting From Scratch (New SIM Router + Full Outdoor Kit)',
    descSw: 'Router mpya ya laini (120k-180k) + Bando 100k + MikroTik + Outdoor AP + Waya.',
    descEn: 'New SIM Router (120k-180k) + 100k Plan + MikroTik + Outdoor AP + Cables.',
    minTotalTzs: 575_000,
    maxTotalTzs: 865_000,
  },
  {
    titleSw: 'MPANGO C: Bajeti Ndogo Sana (Chumba / Mgahawa / Ofisi Ndogo)',
    titleEn: 'OPTION C: Lean Indoor Starter (Room / Cafe / Small Shop)',
    descSw: 'Router ya laini (tayari ipo) + Bando 100k + MikroTik hAP lite/ac2 + Waya (bila AP ya nje).',
    descEn: 'Existing SIM Router + 100k Plan + MikroTik hAP lite/ac2 + Cable (no outdoor AP).',
    minTotalTzs: 210_000,
    maxTotalTzs: 395_000,
  },
];

function sanitizePdfAscii(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function escapePdfText(input: string): string {
  return sanitizePdfAscii(input)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapTextLines(text: string, maxChars: number): string[] {
  const words = sanitizePdfAscii(text).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function fmtTzs(v: number): string {
  return `TZS ${Math.round(v).toLocaleString('en-US')}`;
}

export interface HotspotKitPdfOptions {
  siteCount?: number;
  siteName?: string;
  lang?: 'sw' | 'en';
  includeUps?: boolean;
}

export function buildHotspotSiteKitPdfBlob(options: HotspotKitPdfOptions = {}): Blob {
  const safeSites = Math.max(1, Math.min(20, Math.round(options.siteCount || 1)));
  const isSw = options.lang !== 'en';
  const includeUps = options.includeUps !== false;
  const siteLabel = (options.siteName || '').trim();

  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN_X = 42;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;
  const TOP_Y = 782;
  const BOTTOM_Y = 52;

  const NAVY: [number, number, number] = [0.027, 0.098, 0.259];
  const GOLD_DARK: [number, number, number] = [0.706, 0.325, 0.035];
  const EMERALD: [number, number, number] = [0.024, 0.373, 0.275];
  const SLATE: [number, number, number] = [0.27, 0.33, 0.41];
  const BODY: [number, number, number] = [0.09, 0.12, 0.17];

  const pagesCmds: string[][] = [[]];
  let y = TOP_Y;

  const startNewPage = () => {
    pagesCmds.push([]);
    y = TOP_Y;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < BOTTOM_Y) {
      startNewPage();
    }
  };

  const drawRect = (
    x: number,
    rectY: number,
    w: number,
    h: number,
    fillRgb: [number, number, number],
    strokeRgb?: [number, number, number]
  ) => {
    const cmds = pagesCmds[pagesCmds.length - 1];
    cmds.push(
      `${fillRgb[0].toFixed(3)} ${fillRgb[1].toFixed(3)} ${fillRgb[2].toFixed(3)} rg ${x.toFixed(2)} ${rectY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`
    );
    if (strokeRgb) {
      cmds.push(
        `${strokeRgb[0].toFixed(3)} ${strokeRgb[1].toFixed(3)} ${strokeRgb[2].toFixed(3)} RG 0.6 w ${x.toFixed(2)} ${rectY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`
      );
    }
  };

  const drawLineText = (
    text: string,
    x: number,
    textY: number,
    size: number,
    font: 'F1' | 'F2',
    rgb: [number, number, number]
  ) => {
    pagesCmds[pagesCmds.length - 1].push(
      `BT /${font} ${size} Tf ${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg ${x.toFixed(2)} ${textY.toFixed(2)} Td (${escapePdfText(text)}) Tj ET`
    );
  };

  const drawWrapped = (
    text: string,
    opts: {
      size?: number;
      font?: 'F1' | 'F2';
      color?: [number, number, number];
      indent?: number;
      maxWidth?: number;
      spaceAfter?: number;
    } = {}
  ) => {
    const size = opts.size ?? 9.5;
    const font = opts.font ?? 'F1';
    const color = opts.color ?? BODY;
    const indent = opts.indent ?? 0;
    const width = opts.maxWidth ?? CONTENT_W - indent;
    const maxChars = Math.max(30, Math.floor(width / (size * 0.52)));
    const lines = wrapTextLines(text, maxChars);
    const lineH = size * 1.38;

    for (const line of lines) {
      ensureSpace(lineH);
      drawLineText(line, MARGIN_X + indent, y, size, font, color);
      y -= lineH;
    }
    if (opts.spaceAfter) {
      y -= opts.spaceAfter;
    }
  };

  // ==================== PAGE 1: HEADER & EQUIPMENT LIST ====================
  const dateStr = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  drawLineText(
    isSw
      ? 'AVALON WI-FI HOTSPOT - ORODHA YA VIFAA & MAKADIRIO YA GHARAMA'
      : 'AVALON WI-FI HOTSPOT - SITE HARDWARE KIT & BUDGET ESTIMATE',
    MARGIN_X,
    y,
    10,
    'F2',
    GOLD_DARK
  );
  y -= 18;

  const headingTitle = isSw
    ? `Mahitaji ya Kufunga Site ${safeSites === 1 ? 'Moja (Site 1)' : `${safeSites} za Wi-Fi`}${siteLabel ? ` - ${siteLabel}` : ''}`
    : `Hardware & Budget Checklist for ${safeSites === 1 ? '1 Wi-Fi Site' : `${safeSites} Wi-Fi Sites`}${siteLabel ? ` - ${siteLabel}` : ''}`;
  drawWrapped(headingTitle, { size: 15, font: 'F2', color: NAVY, spaceAfter: 3 });

  drawWrapped(
    isSw
      ? `Tarehe: ${dateStr} | Mfumo: AVALON MikroTik Auto-Hotspot (/wifi) | Chanzo: Laini 100k Unlimited au Fiber/Starlink`
      : `Date: ${dateStr} | Platform: AVALON MikroTik Auto-Hotspot (/wifi) | Uplink: 100k SIM Router or Fiber/Starlink`,
    { size: 8.5, font: 'F1', color: SLATE, spaceAfter: 10 }
  );

  // Table header bar
  ensureSpace(26);
  drawRect(MARGIN_X, y - 16, CONTENT_W, 20, NAVY);
  drawLineText('#', MARGIN_X + 6, y - 10, 8.5, 'F2', [1, 1, 1]);
  drawLineText(isSw ? 'KIFAA & KAZI YAKE' : 'EQUIPMENT & PURPOSE', MARGIN_X + 26, y - 10, 8.5, 'F2', [1, 1, 1]);
  drawLineText(
    isSw ? `BEI (${safeSites} SITE)` : `EST. COST (${safeSites} SITE${safeSites > 1 ? 'S' : ''})`,
    MARGIN_X + 388,
    y - 10,
    8.5,
    'F2',
    [0.98, 0.75, 0.14]
  );
  y -= 24;

  const activeItems = includeUps
    ? HOTSPOT_SITE_KIT_ITEMS
    : HOTSPOT_SITE_KIT_ITEMS.filter((i) => i.required);

  activeItems.forEach((item, idx) => {
    const minItemTotal = item.minTzs * safeSites;
    const maxItemTotal = item.maxTzs * safeSites;
    const priceLabel =
      minItemTotal === maxItemTotal
        ? fmtTzs(minItemTotal)
        : `${fmtTzs(minItemTotal)} - ${Math.round(maxItemTotal).toLocaleString('en-US')}`;

    const nameLines = wrapTextLines(isSw ? item.nameSw : item.nameEn, 62);
    const roleLines = wrapTextLines(isSw ? item.roleSw : item.roleEn, 66);
    const noteLines = wrapTextLines(isSw ? item.noteSw : item.noteEn, 66);
    const boxHeight =
      10 + nameLines.length * 12.5 + roleLines.length * 11.5 + noteLines.length * 10.5 + 8;

    ensureSpace(boxHeight + 6);

    const rowFill: [number, number, number] = idx % 2 === 0 ? [0.976, 0.984, 0.996] : [1, 1, 1];
    drawRect(MARGIN_X, y - boxHeight + 6, CONTENT_W, boxHeight, rowFill, [0.85, 0.89, 0.94]);

    let rowY = y - 7;
    drawLineText(`[ ] ${item.code}`, MARGIN_X + 6, rowY, 8.5, 'F2', NAVY);

    // Right price badge
    drawLineText(priceLabel, MARGIN_X + 380, rowY, 8.5, 'F2', EMERALD);
    if (safeSites > 1) {
      drawLineText(
        `(${fmtTzs(item.minTzs)}/site)`,
        MARGIN_X + 380,
        rowY - 11,
        7.5,
        'F1',
        SLATE
      );
    }

    for (const nl of nameLines) {
      drawLineText(nl, MARGIN_X + 38, rowY, 9.5, 'F2', NAVY);
      rowY -= 12.5;
    }
    for (const rl of roleLines) {
      drawLineText(rl, MARGIN_X + 38, rowY, 8.5, 'F1', BODY);
      rowY -= 11.5;
    }
    for (const ntl of noteLines) {
      drawLineText(ntl, MARGIN_X + 38, rowY, 8, 'F1', GOLD_DARK);
      rowY -= 10.5;
    }

    y -= boxHeight + 4;
  });

  // ==================== MAKADIRIO YA JUMLA (COST SUMMARY BELOW) ====================
  y -= 6;
  ensureSpace(140);
  drawLineText(
    isSw
      ? `MAKADIRIO YA JUMLA YA GHARAMA (${safeSites} SITE${safeSites > 1 ? '' : ' MOJA'})`
      : `ESTIMATED TOTAL INVESTMENT SUMMARY (${safeSites} SITE${safeSites > 1 ? 'S' : ''})`,
    MARGIN_X,
    y,
    11,
    'F2',
    NAVY
  );
  y -= 14;

  for (const sc of HOTSPOT_BUDGET_SCENARIOS) {
    const scMin = (sc.minTotalTzs + (includeUps ? 65_000 : 0)) * safeSites;
    const scMax = (sc.maxTotalTzs + (includeUps ? 95_000 : 0)) * safeSites;
    const descLines = wrapTextLines(isSw ? sc.descSw : sc.descEn, 70);
    const cardH = 26 + descLines.length * 11.5;
    ensureSpace(cardH + 6);

    drawRect(MARGIN_X, y - cardH + 6, CONTENT_W, cardH, [0.996, 0.976, 0.918], [0.92, 0.72, 0.25]);
    drawLineText(isSw ? sc.titleSw : sc.titleEn, MARGIN_X + 10, y - 9, 9.5, 'F2', NAVY);
    drawLineText(
      `${fmtTzs(scMin)} - ${Math.round(scMax).toLocaleString('en-US')}`,
      MARGIN_X + 382,
      y - 9,
      9.5,
      'F2',
      EMERALD
    );
    let dy = y - 22;
    for (const dl of descLines) {
      drawLineText(dl, MARGIN_X + 10, dy, 8.5, 'F1', SLATE);
      dy -= 11.5;
    }
    y -= cardH + 5;
  }

  // ==================== PAGE 2: WIRING, FUP PROTECTION & ROI ====================
  y -= 6;
  ensureSpace(160);
  drawLineText(
    isSw
      ? 'MAELEKEZO YA UUNGANISHAJI & USHAURI WA BIASHARA (SITE SETUP)'
      : 'WIRING GUIDE, BANDWIDTH CONTROL & PROFIT PROJECTION',
    MARGIN_X,
    y,
    11,
    'F2',
    NAVY
  );
  y -= 14;

  const setupSteps = isSw
    ? [
        '1. ZIMA WI-FI YA ROUTER YA LAINI (100K): Wateja wasiunganishe simu zao kwenye router ya laini moja kwa moja; waingie kupitia MikroTik/Access Point pekee.',
        '2. UNGANISHA WAYA (CABLES): Chomeka CAT6 kutoka LAN Port ya Router ya Laini -> Port 1 (WAN) ya MikroTik. Kisha Port 2 ya MikroTik -> Access Point (EAP110/EAP225).',
        '3. WEKA JINA LA WI-FI WAZI (OPEN SSID): Weka jina la Wi-Fi kama AVALON-WIFI bila password; mteja akibonyeza tu simu itafungua ukurasa wa malipo (/wifi).',
        '4. UNGANISHA NA MFUMO WA AVALON: Kwenye Avalon > Hotspot Wi-Fi > Routers & Bei, chagua MikroTik kisha copy "Zero-Touch Script" na paste kwenye MikroTik Terminal.',
        '5. DHIBITI KASI (KINGA YA FUP): Kwenye Hotspot Plans, weka Speed Limit ya 3 Mbps - 4 Mbps kwa kila mteja ili kifurushi cha laini ya 100k kisimalizike mapema.',
      ]
    : [
        '1. DISABLE SIM ROUTER WI-FI: Prevent direct password sharing; force all users through MikroTik + Access Point.',
        '2. CABLE WIRING: Connect CAT6 from SIM Router LAN -> MikroTik Port 1 (WAN). Connect MikroTik Port 2 -> Access Point.',
        '3. OPEN WI-FI SSID: Broadcast an open Wi-Fi name (e.g. AVALON-WIFI); clients automatically redirect to Avalon captive portal (/wifi).',
        '4. SYNC WITH AVALON: Under Avalon > Hotspot Wi-Fi > Routers & Plans, add MikroTik and paste the generated Zero-Touch Script into Terminal.',
        '5. SET SPEED LIMIT (FUP GUARD): Set 3 Mbps - 4 Mbps per plan in Avalon so your 100k monthly SIM bundle serves more customers smoothly.',
      ];

  for (const step of setupSteps) {
    drawWrapped(step, { size: 9, font: 'F1', color: BODY, indent: 6, spaceAfter: 4 });
  }

  y -= 4;
  ensureSpace(70);
  drawRect(MARGIN_X, y - 56, CONTENT_W, 62, [0.933, 0.988, 0.961], [0.22, 0.65, 0.45]);
  drawLineText(
    isSw
      ? 'MAKADIRIO YA MAPATO & KURUDISHA MTAJI (ROI YA SITE 1)'
      : 'ESTIMATED MONTHLY REVENUE & PAYBACK (1 SITE)',
    MARGIN_X + 10,
    y - 9,
    9.5,
    'F2',
    EMERALD
  );
  drawLineText(
    isSw
      ? `- Wastani wa wateja 15 tu kwa siku @ TZS 1,000 = TZS ${ (450_000 * safeSites).toLocaleString('en-US') } / mwezi`
      : `- Just 15 users/day @ TZS 1,000 = TZS ${ (450_000 * safeSites).toLocaleString('en-US') } / month`,
    MARGIN_X + 10,
    y - 24,
    8.8,
    'F1',
    BODY
  );
  drawLineText(
    isSw
      ? `- Ukitoa bando la TZS ${(100_000 * safeSites).toLocaleString('en-US')} = Faida halisi ~TZS ${(350_000 * safeSites).toLocaleString('en-US')} / mwezi`
      : `- Minus TZS ${(100_000 * safeSites).toLocaleString('en-US')} internet plan = Net profit ~TZS ${(350_000 * safeSites).toLocaleString('en-US')} / month`,
    MARGIN_X + 10,
    y - 37,
    8.8,
    'F1',
    BODY
  );
  drawLineText(
    isSw
      ? '- Gharama ya vifaa vyote inarudi ndani ya miezi 1.5 hadi 2 ya mwanzo.'
      : '- Initial hardware cost pays back within 1.5 to 2 months.',
    MARGIN_X + 10,
    y - 50,
    8.8,
    'F2',
    EMERALD
  );
  y -= 68;

  // Apply Royal Navy & Gold Header/Footer bars across all generated pages
  const totalPages = pagesCmds.length;
  const finalizedStreams = pagesCmds.map((cmds, idx) => {
    const headerFooter = [
      `0.027 0.098 0.259 rg 0 ${(PAGE_H - 18).toFixed(2)} ${PAGE_W.toFixed(2)} 18 re f`,
      `0.961 0.620 0.043 rg 0 ${(PAGE_H - 21).toFixed(2)} ${PAGE_W.toFixed(2)} 3 re f`,
      `0.88 0.90 0.94 RG 0.6 w ${MARGIN_X} 36 m ${(PAGE_W - MARGIN_X).toFixed(2)} 36 l S`,
      `BT /F1 8 Tf 0.40 0.45 0.52 rg ${MARGIN_X} 23 Td (${escapePdfText('AVALON WI-FI HOTSPOT KIT & BUDGET - Generated in System')}) Tj ET`,
      `BT /F2 8 Tf 0.027 0.098 0.259 rg ${(PAGE_W - MARGIN_X - 58).toFixed(2)} 23 Td (Page ${idx + 1} / ${totalPages}) Tj ET`,
    ];
    return [...headerFooter, ...cmds].join('\n');
  });

  // Assemble PDF-1.4 document with exact xref byte offsets
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteCursor = 0;

  const pushStr = (s: string) => {
    const bytes = encoder.encode(s);
    chunks.push(bytes);
    byteCursor += bytes.length;
  };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const addObject = (objNum: number, body: string) => {
    offsets[objNum] = byteCursor;
    pushStr(`${objNum} 0 obj\n${body}\nendobj\n`);
  };

  const pageObjNums: number[] = [];
  const contentObjNums: number[] = [];
  let nextObj = 5;
  for (let i = 0; i < finalizedStreams.length; i += 1) {
    pageObjNums.push(nextObj++);
    contentObjNums.push(nextObj++);
  }

  addObject(1, '<< /Type /Catalog /Pages 2 0 R >>');
  addObject(
    2,
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`
  );
  addObject(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  addObject(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  finalizedStreams.forEach((streamText, i) => {
    const pObj = pageObjNums[i];
    const cObj = contentObjNums[i];
    addObject(
      pObj,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cObj} 0 R >>`
    );
    const streamLen = encoder.encode(streamText).length;
    addObject(cObj, `<< /Length ${streamLen} >>\nstream\n${streamText}\nendstream`);
  });

  const xrefOffset = byteCursor;
  const totalObjs = nextObj;
  let xref = `xref\n0 ${totalObjs}\n0000000000 65535 f \n`;
  for (let i = 1; i < totalObjs; i += 1) {
    const offStr = String(offsets[i]).padStart(10, '0');
    xref += `${offStr} 00000 n \n`;
  }
  pushStr(xref);
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const blobParts: BlobPart[] = chunks.map((u8) => {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    return copy;
  });
  return new Blob(blobParts, { type: 'application/pdf' });
}

export function downloadHotspotSiteKitPdf(options: HotspotKitPdfOptions = {}): void {
  const safeSites = Math.max(1, Math.min(20, Math.round(options.siteCount || 1)));
  const blob = buildHotspotSiteKitPdfBlob(options);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `AVALON-WiFi-Site-Kit-${safeSites}Site-Bajeti.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
