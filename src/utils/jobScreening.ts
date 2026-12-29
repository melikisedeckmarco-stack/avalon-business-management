import type { JobApplicationRecord } from '../contractTypes.ts';

export const AVALON_TEMP_PO_BOX = 'P.O. Box 0';
export const AVALON_TEMP_SLP = 'S.L.P. 0';

export type ScreeningSectorId =
  | 'STATIONERY'
  | 'AGENCY'
  | 'PHARMACY'
  | 'SALON'
  | 'GENERAL';

export interface ScreeningQuestionDef {
  id: string;
  sector: ScreeningSectorId | 'ALL';
  promptSw: string;
  promptEn: string;
  placeholderSw: string;
  placeholderEn: string;
  keywords: string[];
}

export const SCREENING_SECTOR_LABELS: Record<
  ScreeningSectorId,
  { sw: string; en: string }
> = {
  STATIONERY: { sw: 'Stationery, Print & Copy', en: 'Stationery, Print & Copy' },
  AGENCY: { sw: 'Uwakala / Cash Point', en: 'Agency Banking / Cash Point' },
  PHARMACY: { sw: 'DLDM / Duka la Dawa', en: 'DLDM / Pharmacy' },
  SALON: { sw: 'Saluni & Urembo', en: 'Salon & Beauty' },
  GENERAL: { sw: 'Duka / POS / Usimamizi', en: 'Retail / POS / Management' },
};

export function detectScreeningSector(positionApplied: string): ScreeningSectorId {
  const s = String(positionApplied || '').toLowerCase();
  if (
    s.includes('stationery') ||
    s.includes('stationary') ||
    s.includes('print') ||
    s.includes('copy') ||
    s.includes('lamination') ||
    s.includes('binding')
  ) {
    return 'STATIONERY';
  }
  if (
    s.includes('wakala') ||
    s.includes('cash point') ||
    s.includes('agency') ||
    s.includes('m-pesa') ||
    s.includes('mpesa') ||
    s.includes('benki') ||
    s.includes('crdb') ||
    s.includes('nmb')
  ) {
    return 'AGENCY';
  }
  if (
    s.includes('dldm') ||
    s.includes('dawa') ||
    s.includes('famasia') ||
    s.includes('pharmacy') ||
    s.includes('addo')
  ) {
    return 'PHARMACY';
  }
  if (
    s.includes('saluni') ||
    s.includes('salon') ||
    s.includes('msusi') ||
    s.includes('urembo') ||
    s.includes('nywele') ||
    s.includes('stylist') ||
    s.includes('beautician')
  ) {
    return 'SALON';
  }
  return 'GENERAL';
}

const SECTOR_QUESTIONS: Record<ScreeningSectorId, ScreeningQuestionDef[]> = {
  STATIONERY: [
    {
      id: 'st-pricing-waste',
      sector: 'STATIONERY',
      promptSw:
        'Unaelewa nini kuhusu tofauti ya bei/kazi kati ya Copy, Print (B&W / Color), Lamination na Binding — na karatasi zikiharibika unazishughulikiaje?',
      promptEn:
        'Explain the difference between Copy, Print (B&W/Color), Lamination, and Binding, and how you handle paper wastage.',
      placeholderSw: 'Mfano: Copy ni 100, Print 300–500; karatasi iliyoharibika naihifadhi na kuirekodi...',
      placeholderEn: 'Describe pricing, paper types, and wastage tracking...',
      keywords: ['copy', 'print', 'color', 'rangi', 'karatasi', 'wastage', 'lamination', 'binding', 'rekodi', 'bei', '100', '300', '500'],
    },
    {
      id: 'st-machine-issue',
      sector: 'STATIONERY',
      promptSw:
        'Mteja ana kazi ya kurasa 50 ya haraka lakini printer imekataa/wino umeisha katikati. Unachukua hatua gani?',
      promptEn:
        'A customer needs 50 urgent pages printed, but the printer jams or runs out of ink midway. What do you do?',
      placeholderSw: 'Eleza namna ya kutuliza mteja, kukagua tatizo na kumtaarifu mmiliki...',
      placeholderEn: 'Explain how you handle the customer, printer issue, and owner update...',
      keywords: ['mteja', 'taarifa', 'mmiliki', 'owner', 'wino', 'ink', 'jam', 'tulia', 'samahani', 'mbadala', 'rekodi'],
    },
    {
      id: 'st-audit-control',
      sector: 'STATIONERY',
      promptSw:
        'Ufanyaje ili kuhakikisha kila shilingi ya print na copy inaonekana kwenye mfumo na hesabu za jioni zinalingana na mashine?',
      promptEn:
        'How do you ensure every single print and copy paid for is recorded and matches the printer counter at closing?',
      placeholderSw: 'Eleza utaratibu wa kurekodi kila kazi kabla au mara baada ya kuchapisha...',
      placeholderEn: 'Describe your recording and counter reconciliation discipline...',
      keywords: ['rekodi', 'mfumo', 'pos', 'kaunta', 'counter', 'jioni', 'hesabu', 'risiti', 'kila', 'lingana'],
    },
    {
      id: 'st-credit-request',
      sector: 'STATIONERY',
      promptSw:
        'Mteja anakuomba ufanye kazi ya shule/ofisi kwa mkopo (deni) lakini huna ruhusa ya mmiliki. Utamjibuje?',
      promptEn:
        'A customer asks for credit on a printing order without Owner approval. How do you respond?',
      placeholderSw: 'Eleza jibu la heshima linalolinda fedha za biashara...',
      placeholderEn: 'Explain your polite response that protects business cash...',
      keywords: ['heshima', 'mmiliki', 'ruhusa', 'idhini', 'fedha', 'deni', 'mkopo', 'sera', 'hapana', 'simu'],
    },
  ],
  AGENCY: [
    {
      id: 'ag-sms-verify',
      sector: 'AGENCY',
      promptSw:
        'Mteja anataka kutoa pesa kubwa lakini una shaka na SMS ya uthibitisho aliyokuletea. Unahakiki vipi kabla ya kutoa cash?',
      promptEn:
        'A customer wants to withdraw a large amount, but the confirmation SMS looks suspicious. How do you verify before paying out cash?',
      placeholderSw: 'Eleza jinsi unavyokagua salio kwenye simu ya wakala mwenyewe kabla ya kutoa pesa...',
      placeholderEn: 'Explain verifying inside the official agent line/balance...',
      keywords: ['salio', 'wakala', 'laini', 'hakiki', 'muamala', 'sms', 'tapeli', 'kitambulisho', 'usitoe', 'balance', 'id'],
    },
    {
      id: 'ag-float-cash',
      sector: 'AGENCY',
      promptSw:
        'Unaelewa nini kuhusu tofauti ya Float na Cash ya mkononi, na jioni mtaji wa jumla unatakiwa kuonekana vipi?',
      promptEn:
        'Explain Float vs Cash on hand, and how total working capital should balance at end of day.',
      placeholderSw: 'Mfano: Float + Cash ya mkononi = Mtaji wa jumla wa laini...',
      placeholderEn: 'Explain how float plus cash equals total capital...',
      keywords: ['float', 'cash', 'taslimu', 'mtaji', 'jumla', 'kamisheni', 'balance', 'jioni', 'lingana', 'rekodi'],
    },
    {
      id: 'ag-wrong-transfer',
      sector: 'AGENCY',
      promptSw:
        'Mteja amekosea namba au anadai alikutumia pesa na anataka umrudishie (reversal). Unachukua hatua zipi za kiusalama?',
      promptEn:
        'A customer claims they sent money to the wrong number and demands an immediate refund/reversal. What steps do you follow?',
      placeholderSw: 'Eleza utaratibu wa kuhakiki muamala, kutotoa pesa ovyo na kuwasiliana na mmiliki/mtandao...',
      placeholderEn: 'Describe safe verification and escalation to owner/provider...',
      keywords: ['reversal', 'mtandao', 'hakiki', 'mmiliki', 'owner', 'muamala', 'risiti', 'kitambulisho', 'utaratibu', 'usirudishe'],
    },
    {
      id: 'ag-rush-errors',
      sector: 'AGENCY',
      promptSw:
        'Foleni ikiwa ndefu au mteja akiwa na hasira/haraka, unafanyaje usikosee kutoa pesa mara mbili au kuhesabu vibaya?',
      promptEn:
        'During a busy queue or with an impatient customer, how do you prevent double payouts or counting errors?',
      placeholderSw: 'Eleza nidhamu yako ya kuhesabu pesa mara mbili na kutumikia mmoja mmoja...',
      placeholderEn: 'Describe your calm, one-at-a-time cash verification process...',
      keywords: ['tulia', 'mmoja', 'hesabu', 'mara mbili', 'subira', 'heshima', 'makosa', 'haraka', 'namba', 'hakiki'],
    },
  ],
  PHARMACY: [
    {
      id: 'ph-fefo-expiry',
      sector: 'PHARMACY',
      promptSw:
        'Unaelewa nini kuhusu tarehe ya mwisho wa matumizi (Expiry Date / FEFO), na ukiona dawa imebakiza miezi 3 unafanya nini?',
      promptEn:
        'What does FEFO / expiry management mean to you, and what do you do when stock has 3 months left?',
      placeholderSw: 'Eleza kupanga zinazowahi kuisha mbele na kumtaarifu mmiliki mapema...',
      placeholderEn: 'Explain first-expired-first-out placement and owner alerting...',
      keywords: ['expiry', 'mbele', 'fefo', 'tarehe', 'mmiliki', 'taarifa', 'ondoa', 'hasara', 'dawa', 'miezi'],
    },
    {
      id: 'ph-referral',
      sector: 'PHARMACY',
      promptSw:
        'Mzazi amekuja na mtoto mwenye homa kali sana au mgonjwa ana dalili nzito bila cheti cha daktari. Utamshaurije?',
      promptEn:
        'A parent brings a child with severe fever or serious symptoms without a prescription. How do you advise them?',
      placeholderSw: 'Eleza mipaka ya DLDM na umuhimu wa rufaa ya kituo cha afya/daktari...',
      placeholderEn: 'Explain referral to hospital/doctor and DLDM safety limits...',
      keywords: ['daktari', 'hospitali', 'kituo', 'afya', 'rufaa', 'referral', 'cheti', 'hatari', 'ushauri', 'addo'],
    },
    {
      id: 'ph-otc-rx',
      sector: 'PHARMACY',
      promptSw:
        'Kwa uelewa wako, ni ipi tofauti kati ya dawa za DLDM (OTC/ADDO) na dawa za agizo la daktari pekee?',
      promptEn:
        'In your own words, what is the difference between DLDM/OTC medicines and prescription-only medicines?',
      placeholderSw: 'Taja mifano au sheria unazozifahamu za uuzaji salama wa dawa...',
      placeholderEn: 'Give examples and basic safe dispensing rules...',
      keywords: ['dawa', 'cheti', 'daktari', 'otc', 'addo', 'dldm', 'baridi', 'mamlaka', 'tfda', 'tmda', 'sheria', 'dozi'],
    },
    {
      id: 'ph-hygiene-records',
      sector: 'PHARMACY',
      promptSw:
        'Unahakikishaje usafi wa duka la dawa, utunzaji wa baridi/joto sahihi, na kurekodi kila dozi inayouzwa?',
      promptEn:
        'How do you maintain pharmacy hygiene, proper storage conditions, and accurate dose-level sales records?',
      placeholderSw: 'Eleza utaratibu wa usafi wa rafu, hewa, na kurekodi mauzo kwenye mfumo...',
      placeholderEn: 'Describe hygiene, storage, and POS recording...',
      keywords: ['usafi', 'rafu', 'joto', 'unyevu', 'rekodi', 'mfumo', 'pos', 'mauzo', 'dozi', 'stoki'],
    },
  ],
  SALON: [
    {
      id: 'sl-services-time',
      sector: 'SALON',
      promptSw:
        'Taja huduma 3 hadi 5 za saluni unazozimudu vizuri sana pamoja na muda wake wa wastani na vifaa vinavyotumika.',
      promptEn:
        'List 3 to 5 salon services you perform best, typical duration, and tools/products used.',
      placeholderSw: 'Mfano: Kusuka yeboyebo, kuosha/blowdry, rangi, makeup, pedicure...',
      placeholderEn: 'List your core salon skills and timing...',
      keywords: ['suka', 'nywele', 'blowdry', 'rangi', 'makeup', 'kucha', 'pedicure', 'manicure', 'osha', 'muda', 'saa'],
    },
    {
      id: 'sl-unhappy-client',
      sector: 'SALON',
      promptSw:
        'Mteja akisema hajaridhika na mtindo au huduma uliyomfanyia, unamsuluhishaje kwa busara ili asipotelee moja kwa moja?',
      promptEn:
        'If a client is unhappy with a hairstyle or service, how do you resolve it calmly so they return?',
      placeholderSw: 'Eleza kusikiliza kwa utulivu, kuomba radhi na kurekebisha inapowezekana...',
      placeholderEn: 'Explain calm listening, empathy, and service recovery...',
      keywords: ['sikiliza', 'samahani', 'radhi', 'rekebisha', 'tulia', 'heshima', 'mteja', 'mmiliki', 'arudi'],
    },
    {
      id: 'sl-hygiene',
      sector: 'SALON',
      promptSw:
        'Unasafishaje na kutunzaje vifaa (chanuo, mikasi, mataulo, mashine) ili kulinda afya na imani ya wateja?',
      promptEn:
        'How do you clean and sanitize combs, scissors, towels, and machines between clients?',
      placeholderSw: 'Eleza dawa/sterilizer, kufua mataulo na usafi wa kiti baada ya kila mteja...',
      placeholderEn: 'Describe disinfection, fresh towels, and workstation hygiene...',
      keywords: ['safisha', 'steril', 'dawa', 'spirit', 'mataulo', 'chanuo', 'mikasi', 'maambukizi', 'usafi', 'kila'],
    },
    {
      id: 'sl-product-control',
      sector: 'SALON',
      promptSw:
        'Mafuta au vifaa vya saluni vinapokwisha au kutumika kwa wateja, unarekodi vipi ili mmiliki ajue matumizi halisi na faida?',
      promptEn:
        'How do you track salon products/consumables and service fees so the Owner sees real profit and stock usage?',
      placeholderSw: 'Eleza kurekodi kila huduma, jina la mhudumu na vifaa vilivyoisha...',
      placeholderEn: 'Explain logging every service, commission, and consumable...',
      keywords: ['rekodi', 'stoki', 'mafuta', 'vifaa', 'faida', 'mfumo', 'pos', 'taarifa', 'mmiliki', 'mapato'],
    },
  ],
  GENERAL: [
    {
      id: 'gn-small-sales',
      sector: 'GENERAL',
      promptSw:
        'Kwa nini ni muhimu kurekodi kila mauzo hata madogo ya TZS 100 kwenye mfumo (POS) badala ya kuandika yote kwa jumla jioni?',
      promptEn:
        'Why is it essential to record every single sale (even TZS 100) in real time instead of writing a lump sum at closing?',
      placeholderSw: 'Eleza umuhimu wa ufuatiliaji wa stoki, faida halisi na uwazi...',
      placeholderEn: 'Explain real-time stock tracking, theft prevention, and true profit...',
      keywords: ['stoki', 'faida', 'uwazi', 'sahau', 'makosa', 'wizi', 'hesabu', 'halisi', 'mfumo', 'pos', 'kila'],
    },
    {
      id: 'gn-shortage',
      sector: 'GENERAL',
      promptSw:
        'Unapofunga zamu jioni ukagundua kuna upungufu wa pesa au bidhaa (shortage), unachukua hatua gani kwanza?',
      promptEn:
        'When closing a shift and noticing a cash or stock shortage, what do you do first?',
      placeholderSw: 'Eleza kuhesabu tena, kukagua rekodi na kumjulisha mmiliki kwa uwazi bila kuficha...',
      placeholderEn: 'Explain recounting, auditing receipts, and reporting honestly...',
      keywords: ['hesabu', 'kagua', 'rekodi', 'taarifa', 'mmiliki', 'owner', 'uwazi', 'ficha', 'ukweli', 'risiti'],
    },
    {
      id: 'gn-discount-debt',
      sector: 'GENERAL',
      promptSw:
        'Mteja anataka kupunguziwa bei au kuchukua bidhaa kwa deni bila idhini ya mmiliki. Utashughulikiaje?',
      promptEn:
        'A customer demands an unauthorized discount or credit purchase. How do you handle it?',
      placeholderSw: 'Eleza namna ya kujibu kwa heshima na kufuata ruhusa ya mmiliki...',
      placeholderEn: 'Explain polite firmness and seeking Owner approval...',
      keywords: ['heshima', 'mmiliki', 'ruhusa', 'idhini', 'sera', 'bei', 'deni', 'faida', 'simu'],
    },
    {
      id: 'gn-challenge',
      sector: 'GENERAL',
      promptSw:
        'Eleza kwa ufupi changamoto moja ya kazi au maisha uliyokumbana nayo na jinsi ulivyoitatua kwa uaminifu na akili.',
      promptEn:
        'Briefly describe a real challenge you faced at work or in life and how you solved it honestly.',
      placeholderSw: 'Toa mfano halisi unaoonyesha tabia yako ya uaminifu na utatuzi wa matatizo...',
      placeholderEn: 'Share a brief concrete example of honesty and problem solving...',
      keywords: ['tatizo', 'changamoto', 'uaminifu', 'suluhisho', 'msaada', 'matokeo', 'kazi', 'mteja', 'tulia'],
    },
  ],
};

const UNIVERSAL_INTEGRITY_QUESTION: ScreeningQuestionDef = {
  id: 'all-integrity-contract',
  sector: 'ALL',
  promptSw:
    'Uko tayari kusaini mkataba wa uaminifu (kurekodi kila muamala kwenye mfumo wa AVALON, kutoficha hasara, na mdhamini wako kuthibitishwa)? Eleza msimamo wako.',
  promptEn:
    'Are you ready to sign a binding honesty & accountability contract (recording every transaction, transparent reporting, and guarantor verification)? Share your stance.',
  placeholderSw: 'Mfano: Ndiyo, niko tayari kwa sababu uaminifu na uwazi ndio msingi wa kazi...',
  placeholderEn: 'Confirm your readiness and explain why...',
  keywords: ['ndiyo', 'tayari', 'yes', 'uaminifu', 'uwazi', 'mkataba', 'mdhamini', 'rekodi', 'ukweli'],
};

export function getScreeningQuestionsForPosition(
  positionApplied: string
): { sector: ScreeningSectorId; questions: ScreeningQuestionDef[] } {
  const sector = detectScreeningSector(positionApplied);
  return {
    sector,
    questions: [...SECTOR_QUESTIONS[sector], UNIVERSAL_INTEGRITY_QUESTION],
  };
}

export function buildStarterApplicationLetter(params: {
  positionApplied: string;
  preferredLocation: string;
  fullName: string;
  educationLevel: string;
  skillsSummary: string;
  experienceSummary: string;
  lang: 'sw' | 'en';
}): string {
  const pos = params.positionApplied.trim() || 'Mhudumu';
  const loc = params.preferredLocation.trim() || 'tawi lolote la AVALON';
  const edu = params.educationLevel.trim() || 'elimu yangu';
  const skills = params.skillsSummary.trim() || 'huduma bora kwa wateja na uaminifu wa fedha';
  const exp = params.experienceSummary.trim();

  if (params.lang === 'en') {
    return [
      `Dear Owner / Management,`,
      ``,
      `I am writing to formally apply for the position of ${pos} at AVALON INVESTMENT (${loc}).`,
      ``,
      `I hold ${edu} and have practical ability in ${skills}.${exp ? ` Previously, I gained experience in: ${exp}.` : ''}`,
      ``,
      `I am honest, disciplined with daily sales records and cash handling, and respectful toward customers. I am ready to work under supervision, verify my guarantor details, and follow all company rules and employment contract terms.`,
      ``,
      `Thank you for considering my application. I look forward to hearing from you for an interview.`,
      ``,
      `Yours sincerely,`,
      params.fullName.trim() || '[Your Full Name]',
    ].join('\n');
  }

  return [
    `Ndugu Mkurugenzi / Mmiliki,`,
    ``,
    `Kwa heshima na unyenyekevu, naomba nafasi ya kazi ya ${pos} katika kampuni ya AVALON INVESTMENT (${loc}).`,
    ``,
    `Nina kiwango cha elimu cha ${edu} na nina ujuzi wa ${skills}.${exp ? ` Aidha, nina uzoefu wa kazi ufuatao: ${exp}.` : ''}`,
    ``,
    `Mimi ni mtu mwaminifu, mwenye nidhamu ya kutunza fedha, vifaa na kurekodi kila muamala kwenye mfumo kwa uwazi. Niko tayari kufanyiwa uhakiki wa kitambulisho na mdhamini wangu pamoja na kufuata masharti yote ya mkataba wa ajira.`,
    ``,
    `Natumai maombi yangu yatapokelewa na kufikiriwa kwa ajili ya usaili. Ahsante sana.`,
    ``,
    `Wako mtiifu,`,
    params.fullName.trim() || '[Jina Lako Kamili]',
  ].join('\n');
}

export interface ReadinessCheckItem {
  id: string;
  labelSw: string;
  labelEn: string;
  earned: number;
  max: number;
  ok: boolean;
  detailSw: string;
  detailEn: string;
}

export interface JobApplicationReadiness {
  score: number; // 0-100
  verdict: 'STRONG' | 'REVIEW' | 'WEAK';
  labelSw: string;
  labelEn: string;
  cls: string;
  summarySw: string;
  summaryEn: string;
  items: ReadinessCheckItem[];
}

export function evaluateJobApplicationReadiness(
  app: JobApplicationRecord
): JobApplicationReadiness {
  const letterLen = (app.applicationLetterBody || '').trim().length;
  const letterScore = letterLen >= 220 ? 20 : letterLen >= 100 ? 14 : letterLen >= 40 ? 8 : 0;

  const answers = Array.isArray(app.screeningAnswers) ? app.screeningAnswers : [];
  const defs = getScreeningQuestionsForPosition(app.positionApplied).questions;
  let qaRaw = 0;
  let answeredSubstantial = 0;
  for (const ans of answers) {
    const text = (ans.answer || '').trim();
    if (text.length >= 25) answeredSubstantial += 1;
    const def = defs.find((d) => d.id === ans.questionId);
    const lower = text.toLowerCase();
    const matchedKw = def
      ? def.keywords.filter((kw) => lower.includes(kw.toLowerCase())).length
      : 0;
    const qPts =
      (text.length >= 40 ? 4 : text.length >= 18 ? 2 : text.length > 0 ? 1 : 0) +
      Math.min(3, matchedKw);
    qaRaw += Math.min(7, qPts);
  }
  const qaScore = Math.min(35, qaRaw);

  const hasIdNumber = (app.idNumber || '').trim().length >= 5;
  const hasSelfie = Boolean(app.applicantPhotoDataUrl);
  const hasIdPhoto = Boolean(app.idPhotoDataUrl);
  const idScore = (hasIdNumber ? 5 : 0) + (hasSelfie ? 5 : 0) + (hasIdPhoto ? 5 : 0);

  const gComplete =
    (app.guarantorName || '').trim().length >= 3 &&
    (app.guarantorPhone || '').replace(/\D+/g, '').length >= 9 &&
    (app.guarantorAddress || '').trim().length >= 3;
  const gHasId = (app.guarantorIdNumber || '').trim().length >= 5;
  const guarantorScore = (gComplete ? 12 : 0) + (gHasId ? 3 : 0);

  const skillsLen = (app.skillsSummary || '').trim().length;
  const expLen = (app.experienceSummary || '').trim().length;
  const profileScore =
    (skillsLen >= 25 ? 8 : skillsLen >= 8 ? 5 : 0) +
    (expLen >= 20 ? 7 : expLen > 0 ? 3 : 0);

  const total = Math.max(0, Math.min(100, letterScore + qaScore + idScore + guarantorScore + profileScore));

  const items: ReadinessCheckItem[] = [
    {
      id: 'qa',
      labelSw: 'Uelewa wa Biashara (Maswali)',
      labelEn: 'Business Understanding Q&A',
      earned: qaScore,
      max: 35,
      ok: qaScore >= 20,
      detailSw: `${answeredSubstantial}/${Math.max(defs.length, answers.length)} yamejibiwa kwa kina`,
      detailEn: `${answeredSubstantial}/${Math.max(defs.length, answers.length)} thoughtfully answered`,
    },
    {
      id: 'letter',
      labelSw: 'Barua Rasmi ya Maombi (S.L.P. 0)',
      labelEn: 'Formal Application Letter',
      earned: letterScore,
      max: 20,
      ok: letterScore >= 14,
      detailSw: letterLen > 0 ? `Herufi ${letterLen} zimeandikwa` : 'Haijaambatanishwa',
      detailEn: letterLen > 0 ? `${letterLen} characters written` : 'Missing',
    },
    {
      id: 'id',
      labelSw: 'Kitambulisho & Picha',
      labelEn: 'Official ID & Photos',
      earned: idScore,
      max: 15,
      ok: idScore === 15,
      detailSw: hasIdNumber && hasSelfie && hasIdPhoto ? 'Kamili (ID + Picha 2)' : 'Pungufu',
      detailEn: hasIdNumber && hasSelfie && hasIdPhoto ? 'Complete (ID + 2 photos)' : 'Incomplete',
    },
    {
      id: 'guarantor',
      labelSw: 'Taarifa za Mdhamini',
      labelEn: 'Guarantor Details',
      earned: guarantorScore,
      max: 15,
      ok: gComplete,
      detailSw: gHasId ? 'Kamili (na ID ya mdhamini)' : gComplete ? 'Kamili (bila ID ya mdhamini)' : 'Pungufu',
      detailEn: gHasId ? 'Complete (with guarantor ID)' : gComplete ? 'Complete (no ID no.)' : 'Incomplete',
    },
    {
      id: 'skills',
      labelSw: 'Ujuzi & Uzoefu',
      labelEn: 'Skills & Experience',
      earned: profileScore,
      max: 15,
      ok: profileScore >= 8,
      detailSw: expLen > 0 ? 'Ana uzoefu ulioelezwa' : 'Ujuzi pekee (mgeni)',
      detailEn: expLen > 0 ? 'Experience described' : 'Skills only (entry level)',
    },
  ];

  if (total >= 75) {
    return {
      score: total,
      verdict: 'STRONG',
      labelSw: 'Mzuri Sana · Anafaa Usaili',
      labelEn: 'Strong Candidate',
      cls: 'text-emerald-700',
      summarySw: 'Majibu yake yanaonyesha uelewa mzuri, barua imekamilika, picha/ID na mdhamini wapo.',
      summaryEn: 'Strong screening depth, complete letter, verified ID photos, and guarantor details.',
      items,
    };
  }
  if (total >= 48) {
    return {
      score: total,
      verdict: 'REVIEW',
      labelSw: 'Wa Kati · Kagua Zaidi',
      labelEn: 'Review Carefully',
      cls: 'text-amber-700',
      summarySw: 'Ana misingi inayofaa lakini soma barua na majibu yake kwa makini kabla ya kumwita usaili.',
      summaryEn: 'Partial depth—review the letter and Q&A carefully before inviting.',
      items,
    };
  }
  return {
    score: total,
    verdict: 'WEAK',
    labelSw: 'Taarifa Hafifu',
    labelEn: 'Weak / Incomplete',
    cls: 'text-rose-700',
    summarySw: 'Baadhi ya majibu, barua au uelewa wa biashara viko chini — hakikisha unamhoji kwa kina kama utamwita.',
    summaryEn: 'Limited letter or screening depth—verify carefully before proceeding.',
    items,
  };
}
