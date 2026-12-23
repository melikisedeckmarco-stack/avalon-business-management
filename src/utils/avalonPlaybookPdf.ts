export interface LoanAllocationItem {
  id: string;
  pct: number;
  titleSw: string;
  titleEn: string;
  ruleSw: string;
  ruleEn: string;
}

export interface PlaybookStep {
  stepNumber: string;
  phaseSw: string;
  phaseEn: string;
  titleSw: string;
  titleEn: string;
  summarySw: string;
  summaryEn: string;
  rulesSw: string[];
  rulesEn: string[];
  avalonActionSw: string;
  avalonActionEn: string;
}

export interface SecretLaw {
  num: string;
  titleSw: string;
  titleEn: string;
  bodySw: string;
  bodyEn: string;
}

export const PLAYBOOK_ALLOCATION: LoanAllocationItem[] = [
  {
    id: 'runway',
    pct: 25,
    titleSw: 'Hifadhi ya Uhai (Survival Runway)',
    titleEn: 'Survival Runway Reserve',
    ruleSw:
      'USIGUSE kwa mzigo. Inalinda kodi ya duka, umeme, posho ya muuzaji na dharura kwa miezi 6 ya mwanzo wakati biashara inajenga wateja.',
    ruleEn:
      'NEVER spend on inventory. Protects shop rent, utilities, staff pay, and emergencies during the first 6 slow months.',
  },
  {
    id: 'stock',
    pct: 50,
    titleSw: 'Stoki Inayozunguka Haraka / Float',
    titleEn: 'Fast-Moving Core Stock / Float',
    ruleSw:
      'Anza na nusu ya fungu hili siku 45 za mwanzo, angalia bidhaa 20% zinazotoka kila siku, kisha ingiza nusu iliyobaki kwenye zinazouza haraka tu.',
    ruleEn:
      'Deploy half in the first 45 days, track the top 20% fastest-moving items, then invest the remaining half strictly into winners.',
  },
  {
    id: 'setup',
    pct: 12.5,
    titleSw: 'Eneo, Rafu & Vibali (Setup)',
    titleEn: 'Location, Shelves & Permits',
    ruleSw:
      'Lipa kodi ya miezi 3-6 pekee mwanzoni. Rafu safi na bango zuri linatosha — epuka urembo wa milioni 6 kabla hujatengeneza faida ya kwanza.',
    ruleEn:
      'Pay only 3-6 months rent initially. Clean functional shelves beat expensive interior luxury before proving sales.',
  },
  {
    id: 'systems',
    pct: 12.5,
    titleSw: 'Mifumo, QR, Masoko & Akiba ya Marejesho',
    titleEn: 'Systems, QR, Marketing & Loan Buffer',
    ruleSw:
      'Mfumo wa POS & stoki (AVALON), mabango ya QR, namba ya WhatsApp ya biashara, na bafa ya marejesho ya mkopo mwezi 1-2.',
    ruleEn:
      'POS & stock tracking (AVALON), QR signage, WhatsApp business line, and initial 1-2 month loan repayment buffer.',
  },
];

export const PLAYBOOK_STEPS: PlaybookStep[] = [
  {
    stepNumber: '01',
    phaseSw: 'Siku 1 - 30 Kabla ya Mkopo',
    phaseEn: 'Days 1 - 30 Before Loan',
    titleSw: 'Utafiti wa Soko & Kinga ya Mshahara',
    titleEn: 'Market Validation & Salary Protection',
    summarySw:
      'Usichague biashara kwa hisia au kuiga rafiki. Thibitisha tatizo la kila siku mtaani na hakikisha mshahara uliobaki baada ya mkopo unakutosha binafsi.',
    summaryEn:
      'Never pick a business by emotion. Validate daily customer demand first and ensure your net salary still covers personal life.',
    rulesSw: [
      'Hesabu wateja: Kaa karibu na maduka 2-3 ya mtaa unaolenga kwa siku 3 uone wanachouliza zaidi na kinachokosekana.',
      'Kanuni ya Mshahara: Makato ya mkopo wa 20M yasizidi kiwango kitakachokulazimisha kuchukua pesa ya duka kwa mahitaji ya nyumbani.',
      'Chagua sekta yenye mzunguko wa kila siku (Dawa/DLDM, Vifaa vya Ujenzi/Umeme, Wakala wa Fedha, Mahitaji ya nyumbani, au Wi-Fi Hotspot).',
    ],
    rulesEn: [
      'Count real foot traffic for 3 days near target locations and note what customers ask for and miss.',
      'Salary Rule: After loan deductions, your remaining salary must cover personal living so you never drain shop cash.',
      'Prioritize daily-need sectors (Pharmacy, Hardware, Agency Banking, Essentials, or Wi-Fi Hotspot).',
    ],
    avalonActionSw: 'Unda Biashara & Matawi kwenye Mipangilio ya AVALON ili kujaribu bajeti na makadirio.',
    avalonActionEn: 'Create your business profile in AVALON Settings to map initial branches and targets.',
  },
  {
    stepNumber: '02',
    phaseSw: 'Wiki ya Kwanza ya Uzinduzi',
    phaseEn: 'Launch Week',
    titleSw: 'Tenganisha Mtaji, Mauzo & Pesa Binafsi',
    titleEn: 'Strict Separation of Capital, Sales & Personal Money',
    summarySw:
      'Kosa #1 linaloua biashara changa: kudhani pesa yote iliyoingia leo ni faida. Ukiuza 300,000, pengine 245,000 ni mzigo ulioondoka rafuni!',
    summaryEn:
      'The #1 killer of new shops is spending daily revenue as profit. Revenue includes replacement cost of sold stock.',
    rulesSw: [
      'Fungua Lipa Namba / Akaunti maalum ya biashara pekee. Usitumie namba yako binafsi ya mshahara.',
      'Wewe mwenyewe ukitaka bidhaa dukani kwako, lipa au andika kwenye akaunti yako ya deni.',
      'Kila shilingi inayotoka (hata nauli ya boda 1,000 ya kuleta mzigo) lazima iandikwe kwenye Matumizi (Expenses).',
    ],
    rulesEn: [
      'Open a dedicated business payment account; never mix with your personal salary wallet.',
      'If you take items for personal use, record and pay for them like any customer.',
      'Record every outgoing expense, even small transport or packaging costs.',
    ],
    avalonActionSw: 'Tumia Ripoti za Faida (P&L) & Matumizi za AVALON kutenganisha Mauzo na Faida Halisi.',
    avalonActionEn: 'Use AVALON Business Reports (P&L) and Expenses to separate revenue from real net profit.',
  },
  {
    stepNumber: '03',
    phaseSw: 'Mwezi wa 1 - 2',
    phaseEn: 'Months 1 - 2',
    titleSw: 'Siri ya Eneo (Location) & Mtaji wa Stoki (40/60 Rule)',
    titleEn: 'Location Discipline & Staged Inventory (40/60 Rule)',
    summarySw:
      'Eneo lenye wapita-njia na kodi ndogo linashinda fremu ya bei kubwa iliyojificha. Pia usijaze stoo siku ya kwanza.',
    summaryEn:
      'Accessible foot traffic at modest rent beats luxury hidden shops. Never spend 100% of inventory budget on Day 1.',
    rulesSw: [
      'Lipa kodi ya miezi 3-6 pekee mwanzoni — usifunge mtaji kwenye kodi ya mwaka mzima.',
      'Siku 45 za kwanza weka 40%-50% tu ya bajeti ya mzigo. Acha wateja wakuambie wanachokitafuta ndipo ununue kingine.',
      'Epuka dead stock (bidhaa zinazokaa miezi 4 bila kuuzwa — zinafunga mtaji wako wa mkopo).',
    ],
    rulesEn: [
      'Negotiate 3-6 months rent initially instead of locking cash into a 12-month advance.',
      'Spend 40%-50% of stock capital first; let customer requests guide the remaining 50% restock.',
      'Cut dead stock early; slow items trap cash while your bank loan keeps charging interest.',
    ],
    avalonActionSw: 'Fuatilia Bidhaa Zinazotoka Sana na Tahadhari ya Stoki (Min Stock) kwenye Stoki & Ripoti.',
    avalonActionEn: 'Watch Fast-Moving Items and Low-Stock alerts inside AVALON Inventory & Reports.',
  },
  {
    stepNumber: '04',
    phaseSw: 'Ukiwa Ofisini (Mtumishi wa Serikali)',
    phaseEn: 'Managing While Employed',
    titleSw: 'Kudhibiti Wafanyakazi & Kuzuia Wizi wa Taratibu',
    titleEn: 'Staff Control & Preventing Silent Leakage',
    summarySw:
      'Huwezi kuongoza biashara kwa "imani" ukiwa kazini. Imani bila ukaguzi ni mwaliko wa hasara. Mfumo na sheria ndizo zinazokulindia duka.',
    summaryEn:
      'You cannot run a shop on blind trust from your day job. Clear POS rules and spot checks protect both you and honest staff.',
    rulesSw: [
      'Usiajiri ndugu wa karibu ambaye huwezi kumsimamisha akiharibu hesabu. Ajiri kwa mkataba, kitambulisho na mdhamini.',
      'Sheria ya dhahabu: Kila uuzo lazima liingizwe kwenye POS KABLA mteja hajaondoka dukani — mteja apewe risiti/SMS.',
      'Kila jioni muuzaji afunge zamu (Close Shift) na ahesabu Cash mkononi dhidi ya mfumo; mwisho wa wiki fanya Stock Count ya kushtukiza.',
      'Mpe muuzaji bonasi ya uwazi akifikia lengo bila upotevu — mfanyakazi anayepata haki hulinda biashara yako.',
    ],
    rulesEn: [
      'Avoid hiring relatives you cannot hold accountable. Use written contracts and guarantors.',
      'Golden Rule: Every sale enters POS before the customer leaves, backed by an SMS/WhatsApp/print receipt.',
      'Enforce daily Shift Close cash reconciliation plus surprise weekly stock counts on high-value items.',
      'Reward staff with performance bonuses for hitting clean targets with zero shrinkage.',
    ],
    avalonActionSw: 'Washa Zamu (Shifts), Ruhusa za Staff (Staff Permissions), Audit Logs & GPS/Device Security.',
    avalonActionEn: 'Enforce AVALON Shifts, Staff Permissions, Audit Logs, and Device Tracking.',
  },
  {
    stepNumber: '05',
    phaseSw: 'Mwezi wa 3 - 6',
    phaseEn: 'Months 3 - 6',
    titleSw: 'Siri ya Wateja Kurudi, Mikopo & Mzunguko',
    titleEn: 'Customer Retention, Credit Limits & Cashflow',
    summarySw:
      'Kupata mteja mpya ni ghali kuliko kumtunza mteja aliyekwisha nunua. Na usiruhusu mikopo ya mdomo ikufilisi.',
    summaryEn:
      'Keeping an existing buyer costs 5x less than chasing new ones. Never let informal credit wipe out your working capital.',
    rulesSw: [
      'Usikopeshe ovyo miezi 6 ya mwanzo! Mkopo ukiruhusiwa kwa mteja maalumu, weka ukomo (Credit Limit) na tarehe ya kulipa kwenye mfumo.',
      'Hifadhi majina na namba za wateja wako + wape pointi (Loyalty Points) — watarudi tena na tena.',
      'Tumia QR Code ya duka lako na matangazo ya WhatsApp Status yenye mdundo mzuri na bei wazi kila wiki.',
    ],
    rulesEn: [
      'Avoid informal credit in the first 6 months; if allowed for VIPs, set strict system Credit Limits.',
      'Save customer phone numbers and reward repeat visits with Loyalty Points.',
      'Share your store QR code and clean weekly product updates on WhatsApp Status.',
    ],
    avalonActionSw: 'Tumia Wateja & Pointi (Loyalty), Storefront ya Mtandaoni, QR Code & Ujumbe wa WhatsApp/SMS.',
    avalonActionEn: 'Activate AVALON Loyalty, Online Storefront, Direct QR Posters & WhatsApp/SMS receipts.',
  },
  {
    stepNumber: '06',
    phaseSw: 'Mwezi wa 6 - 18',
    phaseEn: 'Months 6 - 18',
    titleSw: 'Kuthibitisha Faida, Kukuza Mtaji & Mkopo wa Supplier',
    titleEn: 'Compounding Profit & Unlocking Supplier Credit',
    summarySw:
      'Miezi 6-12 ya kwanza ni ya kukuza mzizi. Usikimbilie kula faida wala kujenga nyumba kwa pesa ya duka changa.',
    summaryEn:
      'Reinvest 100% of net profits during months 6-12 before upgrading lifestyle. Build supplier trust to unlock interest-free stock credit.',
    rulesSw: [
      'Reinvest 100% ya faida miezi 6-12 ya mwanzo ili mtaji wa 20M ukue hadi 30M-40M huku mkopo ukipungua.',
      'Siri ya matajiri: Lipa wasambazaji (Suppliers) kwa uaminifu kwa miezi 6 — watakupa mzigo wa mkopo (Credit Terms) BILA RIBA, ambao ni mkubwa kuliko mkopo wa benki!',
      'Changanya huduma zinazolishana (mf. Duka + Wakala wa Fedha au Wi-Fi Hotspot) ili mteja akija kutoa hela anunue bidhaa pia.',
    ],
    rulesEn: [
      'Reinvest net profits for 6-12 months to compound your 20M base while paying down loan principal.',
      'Pay suppliers reliably for 6 months to unlock zero-interest trade credit — cheaper than any bank loan.',
      'Add complementary traffic drivers (Agency Banking or Wi-Fi Hotspot inside your store).',
    ],
    avalonActionSw: 'Unganisha Wakala wa Fedha + Biashara + Wi-Fi kwenye Muhtasari Mkuu wa AVALON.',
    avalonActionEn: 'Run Agency, Store POS, and Wi-Fi Hotspot side-by-side in AVALON Executive Overview.',
  },
  {
    stepNumber: '07',
    phaseSw: 'Mwezi wa 18 - 24+',
    phaseEn: 'Months 18 - 24+',
    titleSw: 'Wakati Sahihi wa Kupanua au Kuacha Kazi',
    titleEn: 'When to Scale or Leave Employment Safely',
    summarySw:
      'Usifungue tawi la pili kwa mihemko, na usiache kazi ya serikali mpaka namba zako zikuruhusu kwa uhakika.',
    summaryEn:
      'Scale only after systemized profits, and never resign until your numbers prove long-term independence.',
    rulesSw: [
      'Fungua tawi la 2 tu pale tawi la 1 linapojiendesha lenyewe kwa faida safi miezi 6 mfululizo bila wewe kuwepo kila saa.',
      'Acha kazi ya serikali tu pale ambapo faida HALISI ya biashara (baada ya kodi, mishahara na marejesho) imezidi mshahara wako mara 2-3 kwa miezi 12 mfululizo NA una akiba ya miezi 6 ya maisha.',
      'Hata ukiongeza matawi 5, endelea kukagua namba kila asubuhi kabla ya kufanya maamuzi.',
    ],
    rulesEn: [
      'Open Branch #2 only after Branch #1 runs profitably for 6 consecutive months without constant supervision.',
      'Resign only when net monthly profit exceeds your salary by 2x-3x for 12 straight months plus 6 months personal savings.',
      'As you scale to multiple branches, review daily consolidated cash and stock numbers every morning.',
    ],
    avalonActionSw: 'Tumia AVALON Multi-Branch, Stock Transfers & Backups/Cloud Vault kulinda himaya yako.',
    avalonActionEn: 'Scale cleanly using AVALON Multi-Branch Transfers and encrypted Cloud Vault backups.',
  },
];

export const PLAYBOOK_SECRET_LAWS: SecretLaw[] = [
  {
    num: '01',
    titleSw: 'Mauzo makubwa siyo faida',
    titleEn: 'High sales do not equal profit',
    bodySw:
      'Wafanyabiashara wengi hufurahia kuuza TZS 1,000,000 kwa siku kumbe wanauza kwa hasara au wanakula mtaji. Daima angalia Gross Profit na Gharama halisi.',
    bodyEn:
      'Many shops celebrate huge daily sales while silently losing capital. Always track gross margin minus real operating expenses.',
  },
  {
    num: '02',
    titleSw: 'Kasi ya mzunguko inashinda faida kubwa ya kusubiri',
    titleEn: 'Inventory turnover beats slow high margins',
    bodySw:
      'Ni bora kuuza bidhaa kwa faida ya TZS 500 mara 20 kwa siku (10,000/siku) kuliko kusubiri faida ya TZS 15,000 kwa mwezi mmoja.',
    bodyEn:
      'Making a small margin 20 times a day beats waiting months for one large margin while loan interest keeps running.',
  },
  {
    num: '03',
    titleSw: 'Wizi mdogo wa kila siku ndio hufilisi duka',
    titleEn: 'Small daily leakage kills businesses',
    bodySw:
      'Upotevu wa TZS 5,000 tu kwa siku ni TZS 150,000 kwa mwezi — TZS 1,800,000 kwa mwaka! Zamu ya POS na hesabu ya stoki ndiyo kinga pekee.',
    bodyEn:
      'Losing just TZS 5,000/day drains TZS 1.8M/year. Strict shift closes and surprise stock counts stop silent bleed.',
  },
  {
    num: '04',
    titleSw: 'Usinunue gari au kujenga mapema kwa mkopo wa biashara',
    titleEn: 'Never finance lifestyle from early business cash',
    bodySw:
      'Mafanikio ya miezi 6 ya kwanza ni udanganyifu mtamu. Mtu wa kwanza kumlipa ni mzunguko wa mzigo na mkopo, siyo maonyesho mtaani.',
    bodyEn:
      'Early cash surges deceive many founders. Feed inventory and debt reduction first; upgrade lifestyle only from sustained surplus.',
  },
  {
    num: '05',
    titleSw: 'Uaminifu kwa Supplier ni mtaji mkubwa kuliko benki',
    titleEn: 'Supplier trust is cheaper than bank capital',
    bodySw:
      'Ukilipa bili za msambazaji kwa wakati kwa miezi 6, atakupa mzigo wa TZS 10M-30M kwa mkopo wa siku 14-30 bila riba yoyote.',
    bodyEn:
      'Paying wholesalers on time for 6 months unlocks interest-free 14-30 day stock credit worth more than bank loans.',
  },
  {
    num: '06',
    titleSw: 'Wateja hawarudi kwa bei rahisi pekee — wanarudi kwa uaminifu na upatikanaji',
    titleEn: 'Customers return for reliability, speed & availability',
    bodySw:
      'Usishindane kuua bei hadi uharibu faida. Shindana kwa kuwa na bidhaa muda wote, huduma ya haraka, usafi, na uaminifu.',
    bodyEn:
      'Never win by cutting prices to zero profit. Win by never running out of core items, fast checkout, and warm honesty.',
  },
  {
    num: '07',
    titleSw: 'Biashara isiyo na rekodi za kidigitali ni kamari',
    titleEn: 'A business without daily records is gambling',
    bodySw:
      'Daftari la kawaida huchanika au kupotea na halikuonyeshi faida ya papo hapo. Rekodi za kidigitali zinakupa macho ukiwa kazini au safarini.',
    bodyEn:
      'Paper notebooks hide shrinkage and cannot compute live margins. Digital POS + audit logs give full visibility from anywhere.',
  },
  {
    num: '08',
    titleSw: 'Tenga pesa ya dharura kabla ya kupanua',
    titleEn: 'Hold cash buffer before expanding',
    bodySw:
      'Biashara hupata miezi migumu ya msimu. Bila akiba ya miezi 3-6 ya kodi na mishahara, tawi jipya litaangusha hata tawi la zamani.',
    bodyEn:
      'Every market has seasonal dips. Without 3-6 months of fixed cost reserves, a new branch can collapse your original store.',
  },
  {
    num: '09',
    titleSw: 'Weka mfumo ukiwa mdogo (duka 1)',
    titleEn: 'Systemize while you are small (1 store)',
    bodySw:
      'Ni rahisi kuweka taratibu za POS, risiti na ruhusa ukiwa na mfanyakazi 1-2 kuliko ukishakuwa na matawi 4 yaliyozoea mazoea mabaya.',
    bodyEn:
      'Installing strict POS habits with 1-2 staff is 10x easier than fixing bad habits across 4 chaotic branches.',
  },
  {
    num: '10',
    titleSw: 'Uvumilivu wa mwaka wa kwanza ndio chujio la mashujaa',
    titleEn: 'Year-one discipline separates winners',
    bodySw:
      'Miezi 12 ya kwanza ni shule halisi. Ukikosea usikate tamaa — soma ripoti zako, rekebisha bidhaa au bei haraka, na endelea kusonga mbele.',
    bodyEn:
      'Your first 12 months are paid tuition. Read your weekly numbers honestly, adapt fast, and stay consistent.',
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

export type PlaybookPdfLang = 'sw' | 'en' | 'both';

interface PdfLineSpec {
  text?: string;
  size?: number;
  font?: 'F1' | 'F2'; // F1 = Helvetica, F2 = Helvetica-Bold
  colorRgb?: [number, number, number];
  spaceBefore?: number;
  spaceAfter?: number;
  indent?: number;
  pageBreakBefore?: boolean;
}

function appendLanguageEditionBlocks(
  blocks: PdfLineSpec[],
  safeLoan: number,
  edition: 'sw' | 'en'
): void {
  const isSw = edition === 'sw';
  const fmtTzs = (v: number) => `TZS ${Math.round(v).toLocaleString('en-US')}`;

  const NAVY: [number, number, number] = [0.027, 0.098, 0.259];
  const GOLD_DARK: [number, number, number] = [0.706, 0.325, 0.035];
  const SLATE: [number, number, number] = [0.2, 0.25, 0.33];
  const BODY: [number, number, number] = [0.09, 0.12, 0.17];

  blocks.push({
    text: isSw
      ? 'AVALON INVESTMENT - MWONGOZO RASMI WA BIASHARA & VIJANA (TOLEO LA KISWAHILI)'
      : 'AVALON INVESTMENT - EXECUTIVE BUSINESS & STARTUP PLAYBOOK (ENGLISH EDITION)',
    size: 10,
    font: 'F2',
    colorRgb: GOLD_DARK,
    spaceAfter: 4,
  });
  blocks.push({
    text: isSw
      ? `Siri, Sheria na Hatua 7 za Kuanzisha Biashara (Mtaji ${fmtTzs(safeLoan)})`
      : `7-Step Blueprint & 10 Secret Business Laws (Capital ${fmtTzs(safeLoan)})`,
    size: 15,
    font: 'F2',
    colorRgb: NAVY,
    spaceAfter: 6,
  });
  blocks.push({
    text: isSw
      ? 'Imeandaliwa kwa watumishi na vijana wanaoanza kutoka sifuri hadi biashara ikajitegemea kwa rekodi safi.'
      : 'Built for young entrepreneurs and employed founders starting from scratch to sustainable growth.',
    size: 10,
    font: 'F1',
    colorRgb: SLATE,
    spaceAfter: 10,
  });

  // Section 1: Allocation
  blocks.push({
    text: isSw
      ? `SEHEMU YA 1: MGAWANYO WA KISHERIA WA MTAJI (${fmtTzs(safeLoan)})`
      : `PART 1: CAPITAL ALLOCATION DISCIPLINE (${fmtTzs(safeLoan)})`,
    size: 12,
    font: 'F2',
    colorRgb: NAVY,
    spaceBefore: 6,
    spaceAfter: 5,
  });

  for (const item of PLAYBOOK_ALLOCATION) {
    const amount = (safeLoan * item.pct) / 100;
    blocks.push({
      text: `- ${item.pct}% (${fmtTzs(amount)}): ${isSw ? item.titleSw : item.titleEn}`,
      size: 10.5,
      font: 'F2',
      colorRgb: NAVY,
      spaceBefore: 3,
      spaceAfter: 2,
      indent: 6,
    });
    blocks.push({
      text: isSw ? item.ruleSw : item.ruleEn,
      size: 9.5,
      font: 'F1',
      colorRgb: BODY,
      spaceAfter: 4,
      indent: 14,
    });
  }

  // Section 2: Step by Step
  blocks.push({
    text: isSw
      ? 'SEHEMU YA 2: HATUA 7 KUTOKA SIFURI HADI KUJITEGEMEA'
      : 'PART 2: 7 STEPS FROM SCRATCH TO INDEPENDENCE',
    size: 12,
    font: 'F2',
    colorRgb: NAVY,
    spaceBefore: 10,
    spaceAfter: 5,
  });

  for (const step of PLAYBOOK_STEPS) {
    blocks.push({
      text: `${step.stepNumber}. ${isSw ? step.titleSw : step.titleEn} [${isSw ? step.phaseSw : step.phaseEn}]`,
      size: 11,
      font: 'F2',
      colorRgb: NAVY,
      spaceBefore: 6,
      spaceAfter: 2,
    });
    blocks.push({
      text: isSw ? step.summarySw : step.summaryEn,
      size: 9.5,
      font: 'F1',
      colorRgb: SLATE,
      spaceAfter: 3,
      indent: 8,
    });
    for (const r of isSw ? step.rulesSw : step.rulesEn) {
      blocks.push({
        text: `- ${r}`,
        size: 9.5,
        font: 'F1',
        colorRgb: BODY,
        spaceAfter: 2,
        indent: 14,
      });
    }
    blocks.push({
      text: `AVALON: ${isSw ? step.avalonActionSw : step.avalonActionEn}`,
      size: 9,
      font: 'F2',
      colorRgb: GOLD_DARK,
      spaceAfter: 5,
      indent: 14,
    });
  }

  // Section 3: 10 Unspoken Laws
  blocks.push({
    text: isSw
      ? 'SEHEMU YA 3: SIRI 10 ZILIZOFICHWA NA WAFANYABIASHARA WALIOFANIKIWA'
      : 'PART 3: 10 UNSPOKEN LAWS OF SUCCESSFUL MERCHANTS',
    size: 12,
    font: 'F2',
    colorRgb: NAVY,
    spaceBefore: 10,
    spaceAfter: 5,
  });

  for (const law of PLAYBOOK_SECRET_LAWS) {
    blocks.push({
      text: `${law.num}. ${isSw ? law.titleSw : law.titleEn}`,
      size: 10.5,
      font: 'F2',
      colorRgb: NAVY,
      spaceBefore: 4,
      spaceAfter: 1,
    });
    blocks.push({
      text: isSw ? law.bodySw : law.bodyEn,
      size: 9.5,
      font: 'F1',
      colorRgb: BODY,
      spaceAfter: 4,
      indent: 12,
    });
  }
}

function buildAvalonPlaybookPdfBlob(
  loanAmountTzs: number,
  lang: PlaybookPdfLang = 'both'
): Blob {
  const safeLoan = Number.isFinite(loanAmountTzs) && loanAmountTzs > 0 ? loanAmountTzs : 20_000_000;
  const BODY: [number, number, number] = [0.09, 0.12, 0.17];

  const blocks: PdfLineSpec[] = [];

  if (lang === 'both') {
    appendLanguageEditionBlocks(blocks, safeLoan, 'sw');
    blocks.push({ pageBreakBefore: true });
    appendLanguageEditionBlocks(blocks, safeLoan, 'en');
  } else {
    appendLanguageEditionBlocks(blocks, safeLoan, lang);
  }

  // Paginate onto A4 portrait (595.28 x 841.89 pt)
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN_X = 44;
  const TOP_Y = 782;
  const BOTTOM_Y = 54;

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

  for (const blk of blocks) {
    if (blk.pageBreakBefore) {
      if (pagesCmds[pagesCmds.length - 1].length > 0) {
        startNewPage();
      }
      continue;
    }
    if (!blk.text || !blk.size || !blk.font) continue;
    const indent = blk.indent || 0;
    const approxChars = Math.max(36, Math.floor((PAGE_W - MARGIN_X * 2 - indent) / (blk.size * 0.51)));
    const wrapped = wrapTextLines(blk.text, approxChars);
    const lineH = blk.size * 1.38;

    y -= blk.spaceBefore || 0;
    for (const line of wrapped) {
      ensureSpace(lineH);
      const [r, g, b] = blk.colorRgb || BODY;
      pagesCmds[pagesCmds.length - 1].push(
        `BT /${blk.font} ${blk.size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${(MARGIN_X + indent).toFixed(2)} ${y.toFixed(2)} Td (${escapePdfText(line)}) Tj ET`
      );
      y -= lineH;
    }
    y -= blk.spaceAfter || 0;
  }

  // Add subtle Royal Navy & Gold header/footer rule on every page
  const totalPages = pagesCmds.length;
  const finalizedStreams = pagesCmds.map((cmds, idx) => {
    const headerBar = [
      `0.027 0.098 0.259 rg 0 ${(PAGE_H - 18).toFixed(2)} ${PAGE_W.toFixed(2)} 18 re f`,
      `0.961 0.620 0.043 rg 0 ${(PAGE_H - 21).toFixed(2)} ${PAGE_W.toFixed(2)} 3 re f`,
      `0.88 0.90 0.94 RG 0.6 w ${MARGIN_X} 36 m ${(PAGE_W - MARGIN_X).toFixed(2)} 36 l S`,
      `BT /F1 8 Tf 0.40 0.45 0.52 rg ${MARGIN_X} 23 Td (AVALON INVESTMENT - Business Playbook & Rules [SW + EN] - +255 613 601 119) Tj ET`,
      `BT /F2 8 Tf 0.027 0.098 0.259 rg ${(PAGE_W - MARGIN_X - 58).toFixed(2)} 23 Td (Page ${idx + 1} / ${totalPages}) Tj ET`,
    ];
    return [...headerBar, ...cmds].join('\n');
  });

  // Assemble PDF-1.4 objects with exact byte offsets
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
  pushStr(
    `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const blobParts: BlobPart[] = chunks.map((u8) => {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    return copy;
  });
  return new Blob(blobParts, { type: 'application/pdf' });
}

export function downloadAvalonPlaybookPdf(
  loanAmountTzs: number,
  lang: PlaybookPdfLang = 'both'
): void {
  const blob = buildAvalonPlaybookPdfBlob(loanAmountTzs, lang);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download =
    lang === 'both'
      ? 'AVALON-Playbook-Siri-na-Sheria-20M-SW-EN.pdf'
      : lang === 'en'
      ? 'AVALON-Business-Playbook-20M-EN.pdf'
      : 'AVALON-Siri-na-Sheria-za-Biashara-20M-SW.pdf';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
