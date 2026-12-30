import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Camera,
  CheckCircle2,
  Copy,
  FileBadge2,
  FileText,
  HelpCircle,
  Loader2,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type { ApplicantIdType, JobApplicationStatus } from '../contractTypes';
import { useLanguage } from '../i18n';
import {
  AVALON_TEMP_PO_BOX,
  AVALON_TEMP_SLP,
  buildStarterApplicationLetter,
  getScreeningQuestionsForPosition,
  SCREENING_SECTOR_LABELS,
} from '../utils/jobScreening';

export interface PublicJobBranchOption {
  label: string;
}

interface PublicJobApplicationModalProps {
  isOpen: boolean;
  onClose: () => void;
  branchSuggestions?: string[];
}

const LAST_APP_STORAGE_KEY = 'avalon_last_job_app_v1';

async function compressApplicationPhoto(
  file: File,
  maxDimension: number,
  maxBytesLength: number
): Promise<string> {
  if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
    throw new Error('Tafadhali chagua picha halisi ya JPG, PNG au WebP.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Imeshindwa kusoma picha uliyochagua.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || maxDimension) * scale));
    const height = Math.max(1, Math.round((img.height || maxDimension) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser haiwezi kuchakata picha hii.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    for (const q of [0.84, 0.72, 0.6, 0.48, 0.36]) {
      const jpegUrl = canvas.toDataURL('image/jpeg', q);
      if (jpegUrl.length <= maxBytesLength) return jpegUrl;
    }
    throw new Error('Picha ni kubwa sana. Tafadhali piga tena kwa karibu au punguza ukubwa.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const QUICK_SKILLS = [
  { sw: 'Uwakala (M-Pesa / Benki)', en: 'Mobile & Bank Agency' },
  { sw: 'Stationery, Print & Copy', en: 'Stationery, Print & Copy' },
  { sw: 'Mauzo ya Duka & POS', en: 'Shop Sales & POS' },
  { sw: 'Dawa (DLDM / Famasia)', en: 'Pharmacy / DLDM' },
  { sw: 'Saluni (Ususi / Urembo)', en: 'Salon & Beauty' },
  { sw: 'Kompyuta & Excel/Word', en: 'Computer & Office' },
  { sw: 'Uaminifu wa Fedha & Hesabu', en: 'Cash Handling & Bookkeeping' },
];

const ROLE_OPTIONS = [
  { sw: 'Mhudumu wa Stationery & Printing', en: 'Stationery & Printing Operator' },
  { sw: 'Wakala wa Fedha (Cash Point / M-Pesa / Benki)', en: 'Cash Point / Agency Banking Attendant' },
  { sw: 'Mhudumu wa DLDM (Duka la Dawa Muhimu)', en: 'DLDM / Pharmacy Attendant' },
  { sw: 'Msusi / Mrembo wa Saluni', en: 'Salon Stylist / Beautician' },
  { sw: 'Keshia / Muuzaji Duka (POS)', en: 'Shop Cashier / Sales Attendant' },
  { sw: 'Msimamizi / Meneja wa Tawi', en: 'Branch Supervisor / Manager' },
  { sw: 'Mtaalamu wa Wi-Fi / IT', en: 'Wi-Fi / IT Technician' },
  { sw: 'Nafasi Nyingine / Yoyote', en: 'Other / General Role' },
];

const STATUS_META: Record<
  JobApplicationStatus,
  { sw: string; en: string; cls: string; descSw: string; descEn: string }
> = {
  PENDING: {
    sw: 'Inasubiri Mapitio ya Mmiliki',
    en: 'Pending Owner Review',
    cls: 'text-amber-700',
    descSw: 'Maombi yako yamefika salama kwa Mmiliki wa AVALON. Endelea kutunza namba yako ya kumbukumbu.',
    descEn: 'Your application is safely in the Owner inbox for review.',
  },
  SHORTLISTED: {
    sw: 'Orodha Fupi (Shortlisted)',
    en: 'Shortlisted',
    cls: 'text-blue-700',
    descSw: 'Umefika hatua ya orodha fupi. Mmiliki anaweza kukupigia simu au kutuma wito wa usaili hivi karibuni.',
    descEn: 'You have been shortlisted for further consideration.',
  },
  INTERVIEW_CALLED: {
    sw: 'Umeitwa Kwenye Usaili (Interview)',
    en: 'Invited for Interview',
    cls: 'text-emerald-700',
    descSw: 'Hongera! Tafadhali zingatia tarehe, muda na mahali pa usaili hapo chini na uje na vitambulisho halisi.',
    descEn: 'Congratulations! Please attend your interview at the scheduled time below with original ID.',
  },
  HIRED: {
    sw: 'Umekubaliwa Kazi (Hired)',
    en: 'Hired',
    cls: 'text-emerald-800',
    descSw: 'Hongera! Umekubaliwa kujiunga na timu ya AVALON. Mkataba wako unaandaliwa na Mmiliki.',
    descEn: 'Congratulations! You have been selected to join AVALON.',
  },
  REJECTED: {
    sw: 'Hujachaguliwa Kwa Sasa',
    en: 'Not Selected This Round',
    cls: 'text-rose-700',
    descSw: 'Asante kwa kuomba kazi AVALON. Kwa nafasi hii hatujakuchagua kwa sasa, lakini tutahifadhi taarifa zako kwa fursa zijazo.',
    descEn: 'Thank you for applying. We did not proceed this round, and appreciate your interest.',
  },
};

export const PublicJobApplicationModal: React.FC<PublicJobApplicationModalProps> = ({
  isOpen,
  onClose,
  branchSuggestions = [],
}) => {
  const { lang, t } = useLanguage();
  const [mode, setMode] = useState<'APPLY' | 'CHECK'>('APPLY');

  // Form states
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gender, setGender] = useState<'MALE' | 'FEMALE' | 'UNSPECIFIED'>('UNSPECIFIED');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [regionDistrict, setRegionDistrict] = useState('');
  const [wardStreet, setWardStreet] = useState('');
  const [physicalAddress, setPhysicalAddress] = useState('');
  const [positionApplied, setPositionApplied] = useState(ROLE_OPTIONS[0].sw);
  const [preferredLocation, setPreferredLocation] = useState('Popote Penye Nafasi');
  const [educationLevel, setEducationLevel] = useState('Kidato cha 4 (Form IV)');
  const [skillsSummary, setSkillsSummary] = useState('');
  const [experienceSummary, setExperienceSummary] = useState('');
  const [motivationNote, setMotivationNote] = useState('');
  const [applicationLetterBody, setApplicationLetterBody] = useState('');
  const [screeningAnswerMap, setScreeningAnswerMap] = useState<Record<string, string>>({});

  const [idType, setIdType] = useState<ApplicantIdType>('NIDA');
  const [idNumber, setIdNumber] = useState('');
  const [applicantPhotoDataUrl, setApplicantPhotoDataUrl] = useState('');
  const [idPhotoDataUrl, setIdPhotoDataUrl] = useState('');
  const [certificatePhotoDataUrl, setCertificatePhotoDataUrl] = useState('');
  const [processingPhoto, setProcessingPhoto] = useState<'SELFIE' | 'ID' | 'CERT' | null>(null);

  const [guarantorName, setGuarantorName] = useState('');
  const [guarantorPhone, setGuarantorPhone] = useState('');
  const [guarantorRelationship, setGuarantorRelationship] = useState('Mzazi / Mlezi');
  const [guarantorOccupation, setGuarantorOccupation] = useState('');
  const [guarantorAddress, setGuarantorAddress] = useState('');
  const [guarantorIdType, setGuarantorIdType] = useState<ApplicantIdType | ''>('NIDA');
  const [guarantorIdNumber, setGuarantorIdNumber] = useState('');
  const [declarationAccepted, setDeclarationAccepted] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedReceipt, setSubmittedReceipt] = useState<{
    referenceCode: string;
    fullName: string;
    positionApplied: string;
    preferredLocation: string;
  } | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  // Status check state
  const [checkRef, setCheckRef] = useState(() => {
    try {
      const raw = localStorage.getItem(LAST_APP_STORAGE_KEY);
      if (raw) return (JSON.parse(raw) as { ref?: string }).ref || '';
    } catch {
      // Ignore
    }
    return '';
  });
  const [checkPhone, setCheckPhone] = useState(() => {
    try {
      const raw = localStorage.getItem(LAST_APP_STORAGE_KEY);
      if (raw) return (JSON.parse(raw) as { phone?: string }).phone || '';
    } catch {
      // Ignore
    }
    return '';
  });
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checkedResult, setCheckedResult] = useState<{
    referenceCode: string;
    fullName: string;
    positionApplied: string;
    preferredLocation: string;
    status: JobApplicationStatus;
    interviewDate: string;
    interviewTime: string;
    interviewVenue: string;
    rejectionReason: string;
    createdAt: string;
  } | null>(null);

  const locationChoices = useMemo(() => {
    const defaults = [
      'Bukoba (Stationery & Cash Point)',
      'Geita · Nyankumbu (Saluni / DLDM & Cash Point)',
      'Popote Penye Nafasi',
    ];
    const merged = [...defaults];
    for (const b of branchSuggestions) {
      const clean = b.trim();
      if (clean && !merged.some((x) => x.toLowerCase() === clean.toLowerCase())) {
        merged.push(clean);
      }
    }
    return merged;
  }, [branchSuggestions]);

  const screeningBundle = useMemo(
    () => getScreeningQuestionsForPosition(positionApplied),
    [positionApplied]
  );

  const answeredScreeningCount = useMemo(
    () =>
      screeningBundle.questions.filter(
        (q) => (screeningAnswerMap[q.id] || '').trim().length >= 8
      ).length,
    [screeningAnswerMap, screeningBundle.questions]
  );

  const todayDisplay = useMemo(
    () =>
      new Date().toLocaleDateString(lang === 'sw' ? 'sw-TZ' : 'en-GB', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      }),
    [lang]
  );

  const letterSubjectText = useMemo(
    () =>
      lang === 'sw'
        ? `YAH: MAOMBI YA KAZI YA ${(positionApplied || '...').toUpperCase()}`
        : `REF: APPLICATION FOR ${(positionApplied || '...').toUpperCase()} POSITION`,
    [lang, positionApplied]
  );

  if (!isOpen) return null;

  const handleToggleSkillSuggestion = (skillLabel: string) => {
    setSkillsSummary((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return skillLabel;
      if (trimmed.toLowerCase().includes(skillLabel.toLowerCase())) return prev;
      return `${trimmed}, ${skillLabel}`;
    });
  };

  const handleSelectPhoto = async (
    kind: 'SELFIE' | 'ID' | 'CERT',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setProcessingPhoto(kind);
    try {
      const dataUrl = await compressApplicationPhoto(
        file,
        kind === 'SELFIE' ? 640 : 960,
        kind === 'SELFIE' ? 240_000 : 310_000
      );
      if (kind === 'SELFIE') setApplicantPhotoDataUrl(dataUrl);
      else if (kind === 'ID') setIdPhotoDataUrl(dataUrl);
      else setCertificatePhotoDataUrl(dataUrl);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t('Imeshindwa kupakia picha.', 'Failed to process photo.')
      );
    } finally {
      setProcessingPhoto(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!applicantPhotoDataUrl) {
      setErrorMsg(t('Tafadhali pakia picha yako (Passport / Uso).', 'Please upload your personal photo.'));
      return;
    }
    if (!idPhotoDataUrl) {
      setErrorMsg(
        t('Tafadhali pakia picha ya kitambulisho chako (NIDA / Mpiga Kura / Leseni).', 'Please upload a photo of your official ID.')
      );
      return;
    }
    if (!declarationAccepted) {
      setErrorMsg(
        t('Tafadhali weka tiki kwenye tamko la ukweli kabla ya kutuma.', 'Please confirm the declaration checkbox.')
      );
      return;
    }

    if (applicationLetterBody.trim().length < 40) {
      setErrorMsg(
        t(
          'Tafadhali andika barua yako ya maombi ya kazi (kwenda S.L.P. 0) angalau mistari michache.',
          'Please write your formal application letter (at least 40 characters).'
        )
      );
      return;
    }

    const formattedScreeningAnswers = screeningBundle.questions
      .map((q) => ({
        questionId: q.id,
        questionSw: q.promptSw,
        questionEn: q.promptEn,
        answer: (screeningAnswerMap[q.id] || '').trim(),
      }))
      .filter((item) => item.answer.length > 0);

    if (formattedScreeningAnswers.length < screeningBundle.questions.length) {
      setErrorMsg(
        t(
          `Tafadhali jibu maswali yote ${screeningBundle.questions.length} ya uelewa wa biashara kabla ya kutuma.`,
          `Please answer all ${screeningBundle.questions.length} business understanding questions before submitting.`
        )
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/public/job-applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          phone,
          email,
          gender,
          dateOfBirth,
          regionDistrict,
          wardStreet,
          physicalAddress,
          positionApplied,
          preferredLocation,
          educationLevel,
          skillsSummary,
          experienceSummary,
          motivationNote,
          poBoxAddressed: AVALON_TEMP_PO_BOX,
          applicationLetterSubject: letterSubjectText,
          applicationLetterBody,
          screeningSector: screeningBundle.sector,
          screeningAnswers: formattedScreeningAnswers,
          idType,
          idNumber,
          applicantPhotoDataUrl,
          idPhotoDataUrl,
          certificatePhotoDataUrl,
          guarantorName,
          guarantorPhone,
          guarantorRelationship,
          guarantorOccupation,
          guarantorAddress,
          guarantorIdType,
          guarantorIdNumber,
          declarationAccepted,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        referenceCode?: string;
        fullName?: string;
        positionApplied?: string;
        preferredLocation?: string;
        error?: string;
      };
      if (!res.ok || !data.referenceCode) {
        setErrorMsg(data.error || t('Imeshindwa kutuma maombi. Jaribu tena.', 'Failed to submit application.'));
        return;
      }

      try {
        localStorage.setItem(
          LAST_APP_STORAGE_KEY,
          JSON.stringify({ ref: data.referenceCode, phone })
        );
      } catch {
        // Ignore storage error
      }
      setCheckRef(data.referenceCode);
      setCheckPhone(phone);
      setSubmittedReceipt({
        referenceCode: data.referenceCode,
        fullName: data.fullName || fullName,
        positionApplied: data.positionApplied || positionApplied,
        preferredLocation: data.preferredLocation || preferredLocation,
      });
    } catch {
      setErrorMsg(t('Tatizo la mtandao. Hakikisha intaneti ipo kisha jaribu tena.', 'Network error. Check internet and retry.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckError(null);
    setCheckedResult(null);
    setCheckingStatus(true);
    try {
      const params = new URLSearchParams({
        ref: checkRef.trim().toUpperCase(),
        phone: checkPhone.trim(),
      });
      const res = await fetch(`/api/public/job-applications/status?${params.toString()}`);
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        referenceCode?: string;
        fullName?: string;
        positionApplied?: string;
        preferredLocation?: string;
        status?: JobApplicationStatus;
        interviewDate?: string;
        interviewTime?: string;
        interviewVenue?: string;
        rejectionReason?: string;
        createdAt?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.referenceCode || !data.status) {
        setCheckError(data.error || t('Maombi hayakupatikana.', 'Application not found.'));
        return;
      }
      setCheckedResult({
        referenceCode: data.referenceCode,
        fullName: data.fullName || '',
        positionApplied: data.positionApplied || '',
        preferredLocation: data.preferredLocation || '',
        status: data.status,
        interviewDate: data.interviewDate || '',
        interviewTime: data.interviewTime || '',
        interviewVenue: data.interviewVenue || '',
        rejectionReason: data.rejectionReason || '',
        createdAt: data.createdAt || '',
      });
    } catch {
      setCheckError(t('Tatizo la mtandao. Jaribu tena.', 'Network error. Try again.'));
    } finally {
      setCheckingStatus(false);
    }
  };

  const copyReference = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 2500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const resetFormForAnother = () => {
    setSubmittedReceipt(null);
    setFullName('');
    setPhone('');
    setEmail('');
    setIdNumber('');
    setApplicantPhotoDataUrl('');
    setIdPhotoDataUrl('');
    setGuarantorName('');
    setGuarantorPhone('');
    setGuarantorOccupation('');
    setGuarantorAddress('');
    setGuarantorIdNumber('');
    setSkillsSummary('');
    setExperienceSummary('');
    setMotivationNote('');
    setApplicationLetterBody('');
    setScreeningAnswerMap({});
    setDeclarationAccepted(false);
    setErrorMsg(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={t('Sanduku la Maombi ya Kazi AVALON', 'AVALON Job Application Box')}
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[93vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#071942] text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-amber-300 tracking-wide">
              AVALON INVESTMENT · {t('AJIRA & UTARATIBU WA KUAJIRI', 'CAREERS & HIRING')}
            </div>
            <h2 className="font-display text-base sm:text-lg font-extrabold text-white truncate">
              {t('Sanduku la Kuomba Kazi AVALON', 'Apply for a Job at AVALON')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Funga', 'Close')}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Clean Segmented Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setMode('APPLY')}
              className={`px-3.5 py-1.5 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                mode === 'APPLY'
                  ? 'bg-[#071942] text-amber-300 shadow-xs'
                  : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              {t('Jaza Fomu ya Maombi', 'Fill Application Form')}
            </button>
            <button
              type="button"
              onClick={() => setMode('CHECK')}
              className={`px-3.5 py-1.5 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                mode === 'CHECK'
                  ? 'bg-[#071942] text-amber-300 shadow-xs'
                  : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              {t('Fuatilia Ombi Lako', 'Check Application Status')}
            </button>
          </div>
          <span className="text-[11px] text-slate-500">
            {t('Taarifa zako zinatunzwa kwa siri ya Mwajiri pekee', 'Your ID & photos are strictly confidential')}
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {mode === 'CHECK' ? (
            <div className="space-y-4">
              <form onSubmit={(e) => void handleCheckStatus(e)} className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="text-xs text-slate-600">
                  {t(
                    'Weka namba yako ya kumbukumbu ya maombi (AVL-AJIRA-...) pamoja na namba ya simu uliyotumia ili kuona kama umeitwa usaili.',
                    'Enter your application reference number and phone number to view your review status.'
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Namba ya Ombi *', 'Reference Code *')}</span>
                    <input
                      required
                      type="text"
                      value={checkRef}
                      onChange={(e) => setCheckRef(e.target.value)}
                      placeholder="AVL-AJIRA-2026-XXXXX"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Namba ya Simu *', 'Phone Number *')}</span>
                    <input
                      required
                      type="tel"
                      value={checkPhone}
                      onChange={(e) => setCheckPhone(e.target.value)}
                      placeholder="07XX XXX XXX"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={checkingStatus}
                  className="min-h-[42px] px-5 rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
                >
                  {checkingStatus ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>{checkingStatus ? t('Inatafuta...', 'Checking...') : t('Angalia Hali ya Ombi', 'Check Status')}</span>
                </button>
              </form>

              {checkError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{checkError}</span>
                </div>
              )}

              {checkedResult && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <div className="font-mono text-xs text-slate-500 tabular-nums">
                        {checkedResult.referenceCode}
                      </div>
                      <div className="font-display font-bold text-base text-[#071942]">
                        {checkedResult.fullName}
                      </div>
                    </div>
                    <div className={`text-sm font-extrabold ${STATUS_META[checkedResult.status].cls}`}>
                      {lang === 'sw'
                        ? STATUS_META[checkedResult.status].sw
                        : STATUS_META[checkedResult.status].en}
                    </div>
                  </div>
                  <div className="text-xs text-slate-700 space-y-1">
                    <div>
                      <strong>{t('Nafasi:', 'Role:')}</strong> {checkedResult.positionApplied}
                      {checkedResult.preferredLocation ? ` · ${checkedResult.preferredLocation}` : ''}
                    </div>
                    <p className="text-slate-600 leading-relaxed pt-1">
                      {lang === 'sw'
                        ? STATUS_META[checkedResult.status].descSw
                        : STATUS_META[checkedResult.status].descEn}
                    </p>
                  </div>
                  {checkedResult.status === 'INTERVIEW_CALLED' && (
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-950 space-y-1">
                      <div className="font-bold text-emerald-800">
                        {t('Ratiba ya Usaili (Interview Schedule)', 'Interview Schedule')}
                      </div>
                      <div>
                        <strong>{t('Tarehe:', 'Date:')}</strong> {checkedResult.interviewDate || t('Itathibitishwa', 'TBA')}
                        {' · '}
                        <strong>{t('Muda:', 'Time:')}</strong> {checkedResult.interviewTime || t('Itathibitishwa', 'TBA')}
                      </div>
                      {checkedResult.interviewVenue && (
                        <div>
                          <strong>{t('Mahali:', 'Venue:')}</strong> {checkedResult.interviewVenue}
                        </div>
                      )}
                    </div>
                  )}
                  {checkedResult.status === 'REJECTED' && checkedResult.rejectionReason && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700">
                      <strong>{t('Maoni:', 'Feedback:')}</strong> {checkedResult.rejectionReason}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : submittedReceipt ? (
            <div className="py-4 space-y-5 text-center">
              <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-xl font-extrabold text-[#071942]">
                  {t('Maombi Yako Yamepokelewa!', 'Application Submitted Successfully!')}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
                  {t(
                    'Asante kwa kuomba nafasi ya kazi AVALON. Mmiliki atapitia taarifa zako, kitambulisho, picha na mdhamini kisha atawasiliana nawe kupitia simu au WhatsApp.',
                    'Thank you for applying at AVALON. The Owner will review your details, ID, and guarantor before contacting you.'
                  )}
                </p>
              </div>

              <div className="max-w-md mx-auto rounded-xl border-2 border-amber-300 bg-amber-50/70 p-4 space-y-2">
                <div className="text-[11px] font-bold text-amber-800 uppercase tracking-wider">
                  {t('Namba Yako ya Kumbukumbu (Tunza Namba Hii)', 'Your Tracking Reference')}
                </div>
                <div className="font-mono text-xl font-extrabold text-[#071942] tabular-nums">
                  {submittedReceipt.referenceCode}
                </div>
                <div className="text-xs text-slate-700">
                  {submittedReceipt.fullName} · {submittedReceipt.positionApplied}
                </div>
                <div className="pt-1 flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyReference(submittedReceipt.referenceCode)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#071942] text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedRef ? t('Imenakiliwa!', 'Copied!') : t('Nakili Namba', 'Copy Code')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('CHECK')}
                    className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-bold cursor-pointer"
                  >
                    {t('Fuatilia Hali', 'Track Status')}
                  </button>
                </div>
              </div>

              <div className="flex justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={resetFormForAnother}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t('Tuma Ombi Jingine', 'Submit Another')}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2 rounded-xl bg-[#071942] text-white text-xs font-bold cursor-pointer"
                >
                  {t('Funga Sanduku', 'Close')}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5 text-xs">
              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Section 1: Nafasi & Tawi */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center gap-2 font-display font-bold text-sm text-[#071942]">
                  <Briefcase className="w-4 h-4 text-amber-600" />
                  <span>{t('1. Nafasi ya Kazi & Kituo Unachopendelea', '1. Position & Preferred Branch')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Nafasi Unayoomba *', 'Position Applied For *')}</span>
                    <input
                      required
                      list="avalon-job-role-list"
                      value={positionApplied}
                      onChange={(e) => setPositionApplied(e.target.value)}
                      placeholder={t('Chagua au andika nafasi...', 'Choose or type position...')}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    />
                    <datalist id="avalon-job-role-list">
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r.sw} value={lang === 'sw' ? r.sw : r.en} />
                      ))}
                    </datalist>
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Eneo / Tawi Unalotaka Kufanya Kazi', 'Preferred Location / Branch')}</span>
                    <select
                      value={preferredLocation}
                      onChange={(e) => setPreferredLocation(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    >
                      {locationChoices.map((loc) => (
                        <option key={loc} value={loc}>
                          {loc}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {/* Section 2: Taarifa Binafsi & Anwani */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center gap-2 font-display font-bold text-sm text-[#071942]">
                  <MapPin className="w-4 h-4 text-amber-600" />
                  <span>{t('2. Taarifa Binafsi & Anwani ya Makazi', '2. Personal Details & Physical Address')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Majina Matatu Kamili *', 'Full Name *')}</span>
                    <input
                      required
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Mfano: Neema Joseph Mwakyusa"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Namba ya Simu (WhatsApp/SMS) *', 'Phone Number *')}</span>
                    <input
                      required
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="07XX XXX XXX"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-slate-900 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Mkoa & Wilaya Unapoishi *', 'Region & District *')}</span>
                    <input
                      required
                      type="text"
                      value={regionDistrict}
                      onChange={(e) => setRegionDistrict(e.target.value)}
                      placeholder="Mfano: Bukoba Mjini, Kagera / Geita"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Kata / Mtaa / Kijiji', 'Ward / Street')}</span>
                    <input
                      type="text"
                      value={wardStreet}
                      onChange={(e) => setWardStreet(e.target.value)}
                      placeholder="Mfano: Kata ya Nyankumbu / Hamugembe"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-slate-900"
                    />
                  </label>
                </div>

                <label className="space-y-1 block">
                  <span className="font-semibold text-slate-700">
                    {t('Anwani Kamili ya Nyumbani & Alama Maarufu *', 'Detailed Residential Address & Landmarks *')}
                  </span>
                  <input
                    required
                    type="text"
                    value={physicalAddress}
                    onChange={(e) => setPhysicalAddress(e.target.value)}
                    placeholder="Mfano: Mtaa wa Sokoni, Nyumba Na. 14 karibu na Shule ya Msingi..."
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Jinsia', 'Gender')}</span>
                    <select
                      value={gender}
                      onChange={(e) => setGender(e.target.value as 'MALE' | 'FEMALE' | 'UNSPECIFIED')}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    >
                      <option value="UNSPECIFIED">{t('Chagua...', 'Select...')}</option>
                      <option value="FEMALE">{t('Mwanamke', 'Female')}</option>
                      <option value="MALE">{t('Mwanaume', 'Male')}</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Tarehe ya Kuzaliwa', 'Date of Birth')}</span>
                    <input
                      type="date"
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-slate-900 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Barua Pepe (Hiari)', 'Email (Optional)')}</span>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="jina@email.com"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-slate-900"
                    />
                  </label>
                </div>
              </div>

              {/* Section 3: Elimu, Ujuzi & Uzoefu */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center gap-2 font-display font-bold text-sm text-[#071942]">
                  <UserCheck className="w-4 h-4 text-amber-600" />
                  <span>{t('3. Elimu, Ujuzi & Uzoefu Ulionao', '3. Education, Skills & Experience')}</span>
                </div>

                <label className="space-y-1 block">
                  <span className="font-semibold text-slate-700">{t('Kiwango cha Elimu', 'Education Level')}</span>
                  <select
                    value={educationLevel}
                    onChange={(e) => setEducationLevel(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    <option value="Elimu ya Msingi (Darasa la 7)">{t('Elimu ya Msingi (Darasa la 7)', 'Primary Education')}</option>
                    <option value="Kidato cha 4 (Form IV)">{t('Kidato cha 4 (Form IV)', 'O-Level (Form IV)')}</option>
                    <option value="Kidato cha 6 (Form VI)">{t('Kidato cha 6 (Form VI)', 'A-Level (Form VI)')}</option>
                    <option value="Cheti (Certificate / VETA / ADDO)">{t('Cheti (VETA / ADDO / Chuo)', 'Certificate / VETA / ADDO')}</option>
                    <option value="Stashahada (Diploma)">{t('Stashahada (Diploma)', 'Diploma')}</option>
                    <option value="Shahada (Degree)">{t('Shahada (Degree)', 'Bachelor Degree')}</option>
                  </select>
                </label>

                <div className="space-y-1.5">
                  <span className="font-semibold text-slate-700 block">
                    {t('Ujuzi Ulionao * (Bonyeza kuongeza au andika mwenyewe)', 'Your Skills * (Tap to add or type)')}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_SKILLS.map((sk) => {
                      const label = lang === 'sw' ? sk.sw : sk.en;
                      return (
                        <button
                          key={sk.sw}
                          type="button"
                          onClick={() => handleToggleSkillSuggestion(label)}
                          className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-amber-50 hover:border-amber-300 text-[11px] font-medium text-slate-700 cursor-pointer transition-colors"
                        >
                          + {label}
                        </button>
                      );
                    })}
                  </div>
                  <textarea
                    required
                    rows={2}
                    value={skillsSummary}
                    onChange={(e) => setSkillsSummary(e.target.value)}
                    placeholder={t(
                      'Eleza kazi unazomudu vizuri (mfano: kutumia mashine ya printing/photocopy, lamination, M-Pesa/CRDB Wakala, utunzaji wa dawa, hesabu za fedha)...',
                      'Describe what you can do well...'
                    )}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Uzoefu wa Kazi (Kama upo)', 'Work Experience (If any)')}</span>
                    <textarea
                      rows={2}
                      value={experienceSummary}
                      onChange={(e) => setExperienceSummary(e.target.value)}
                      placeholder="Mfano: Mwaka 1 Stationery & M-Pesa Bukoba..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Maelezo Mafupi Kukuhusu (Hiari)', 'Short Note (Optional)')}</span>
                    <textarea
                      rows={2}
                      value={motivationNote}
                      onChange={(e) => setMotivationNote(e.target.value)}
                      placeholder="Kwa nini unataka kufanya kazi nasi?"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                    />
                  </label>
                </div>
              </div>

              {/* Section 4: Barua Rasmi ya Maombi (P.O. Box 0) */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-display font-bold text-sm text-[#071942]">
                    <FileText className="w-4 h-4 text-amber-600" />
                    <span>
                      {t(
                        `4. Barua Rasmi ya Maombi ya Kazi (${AVALON_TEMP_SLP})`,
                        `4. Formal Application Letter (${AVALON_TEMP_PO_BOX})`
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setApplicationLetterBody(
                        buildStarterApplicationLetter({
                          positionApplied,
                          preferredLocation,
                          fullName,
                          educationLevel,
                          skillsSummary,
                          experienceSummary,
                          lang,
                        })
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[#071942] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-700" />
                    <span>{t('Jaza Kiolezo cha Kuanzia', 'Insert Starter Template')}</span>
                  </button>
                </div>

                {/* Live Tanzanian Letterhead Preview */}
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-[11px] text-slate-700 space-y-2 leading-relaxed">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-[#071942] uppercase">
                        {t('KWA (MWAJIRI):', 'TO (EMPLOYER):')}
                      </div>
                      <div className="font-semibold text-slate-900">
                        Mkurugenzi / Mmiliki
                      </div>
                      <div className="font-extrabold text-[#071942]">
                        AVALON INVESTMENT
                      </div>
                      <div className="font-mono font-bold text-amber-800">
                        {AVALON_TEMP_SLP} ({AVALON_TEMP_PO_BOX})
                      </div>
                      <div className="text-slate-500">
                        {preferredLocation || 'Tanzania'}
                      </div>
                    </div>
                    <div className="sm:text-right text-slate-600">
                      <div className="font-semibold text-slate-900">
                        {fullName || t('[Jina Lako]', '[Your Name]')}
                      </div>
                      <div>
                        {[wardStreet, regionDistrict].filter(Boolean).join(', ') ||
                          t('[Anwani Yako]', '[Your Address]')}
                      </div>
                      <div className="font-mono">{phone || t('[Simu Yako]', '[Phone]')}</div>
                      <div className="text-slate-500 mt-0.5">{todayDisplay}</div>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-200 font-bold text-[#071942] underline underline-offset-2">
                    {letterSubjectText}
                  </div>
                  <div className="text-[10.5px] text-slate-500">
                    {t(
                      'Kumbuka: Sanduku la posta linatumia P.O. Box 0 kwa muda hadi usajili rasmi utakapokamilika.',
                      'Note: P.O. Box 0 is used temporarily pending official postal registration.'
                    )}
                  </div>
                </div>

                <label className="space-y-1 block">
                  <span className="font-semibold text-slate-700">
                    {t(
                      'Andika Mwili wa Barua Yako Hapa * (Eleza kwa nini unafaa na uwezo wako)',
                      'Write Your Letter Body Here *'
                    )}
                  </span>
                  <textarea
                    required
                    rows={7}
                    value={applicationLetterBody}
                    onChange={(e) => setApplicationLetterBody(e.target.value)}
                    placeholder={t(
                      'Ndugu Mkurugenzi / Mmiliki,\n\nKwa heshima naomba nafasi ya kazi ya... Nina uzoefu / ujuzi wa... Niko tayari kutii masharti na kutunza mali za kampuni...\n\nWako mtiifu,\nJina Lako',
                      'Dear Owner / Management,\n\nI am writing to apply for...\n\nYours sincerely,\nYour Name'
                    )}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-slate-900 leading-relaxed"
                  />
                  <div className="text-right text-[11px] text-slate-500 tabular-nums">
                    {applicationLetterBody.trim().length} {t('herufi', 'chars')}
                  </div>
                </label>
              </div>

              {/* Section 5: Maswali ya Udadisi (Business Understanding Screening) */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-display font-bold text-sm text-[#071942]">
                    <HelpCircle className="w-4 h-4 text-blue-700" />
                    <span>
                      {t(
                        `5. Maswali ya Uelewa wa Biashara — ${SCREENING_SECTOR_LABELS[screeningBundle.sector].sw}`,
                        `5. Business Screening Questions — ${SCREENING_SECTOR_LABELS[screeningBundle.sector].en}`
                      )}
                    </span>
                  </div>
                  <span className="text-[11px] font-bold text-blue-800 tabular-nums">
                    {answeredScreeningCount}/{screeningBundle.questions.length}{' '}
                    {t('yamejibiwa', 'answered')}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {t(
                    'Maswali haya yamebadilika kulingana na nafasi uliyochagua. Jibu kwa maneno yako na ukweli — mfumo utaandaa CV/Wasifu wako moja kwa moja kwa Mmiliki.',
                    'These questions adapt to your selected role. Answer honestly in your own words — the system auto-generates your CV for the Owner.'
                  )}
                </p>

                <div className="space-y-3">
                  {screeningBundle.questions.map((q, idx) => (
                    <label
                      key={q.id}
                      className="block rounded-lg border border-slate-200 bg-white p-3 space-y-1.5"
                    >
                      <span className="font-semibold text-slate-900 leading-snug block">
                        {idx + 1}. {lang === 'sw' ? q.promptSw : q.promptEn} *
                      </span>
                      <textarea
                        required
                        rows={2}
                        value={screeningAnswerMap[q.id] || ''}
                        onChange={(e) =>
                          setScreeningAnswerMap((prev) => ({
                            ...prev,
                            [q.id]: e.target.value,
                          }))
                        }
                        placeholder={lang === 'sw' ? q.placeholderSw : q.placeholderEn}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 text-xs"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Section 6: Kitambulisho Rasmi & Picha */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center gap-2 font-display font-bold text-sm text-[#071942]">
                  <FileBadge2 className="w-4 h-4 text-amber-600" />
                  <span>{t('6. Kitambulisho Rasmi & Picha Yako', '6. Official ID Document & Photos')}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Aina ya Kitambulisho *', 'ID Type *')}</span>
                    <select
                      value={idType}
                      onChange={(e) => setIdType(e.target.value as ApplicantIdType)}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    >
                      <option value="NIDA">{t('Kitambulisho cha Taifa (NIDA)', 'National ID (NIDA)')}</option>
                      <option value="VOTER_ID">{t('Kitambulisho cha Mpiga Kura (NEC/INEC)', 'Voter ID Card')}</option>
                      <option value="DRIVING_LICENSE">{t('Leseni ya Udereva', 'Driving License')}</option>
                      <option value="PASSPORT">{t('Pasipoti ya Kusafiria', 'Passport')}</option>
                      <option value="ZANZIBAR_ID">{t('Kitambulisho cha Mzanzibari', 'Zanzibar ID')}</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Namba ya Kitambulisho *', 'ID Number *')}</span>
                    <input
                      required
                      type="text"
                      value={idNumber}
                      onChange={(e) => setIdNumber(e.target.value)}
                      placeholder="19980512-XXXXX-XXXXX-XX / T-XXXX"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-slate-900"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {/* Photo 1: Applicant Selfie / Passport */}
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 space-y-2">
                    <div className="font-semibold text-slate-800">
                      {t('Picha Yako (Uso / Passport) *', 'Your Photo (Face / Passport) *')}
                    </div>
                    {applicantPhotoDataUrl ? (
                      <div className="flex items-center gap-3">
                        <img
                          src={applicantPhotoDataUrl}
                          alt="Applicant"
                          className="w-16 h-16 rounded-lg object-cover border border-slate-300 shrink-0"
                        />
                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold text-emerald-700">
                            {t('Picha imepakiwa tayari', 'Photo uploaded')}
                          </div>
                          <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 cursor-pointer hover:bg-slate-100">
                            <Camera className="w-3.5 h-3.5" />
                            <span>{t('Badili Picha', 'Change')}</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              onChange={(e) => void handleSelectPhoto('SELFIE', e)}
                              className="hidden"
                            />
                          </label>
                        </div>
                      </div>
                    ) : (
                      <label className="flex items-center justify-center gap-2 min-h-[54px] px-3 rounded-lg bg-white border border-slate-300 hover:border-[#071942] text-xs font-semibold text-[#071942] cursor-pointer transition-colors">
                        {processingPhoto === 'SELFIE' ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Camera className="w-4 h-4 text-amber-600" />
                        )}
                        <span>{t('Chagua / Piga Picha Yako', 'Upload / Take Your Photo')}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handleSelectPhoto('SELFIE', e)}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>

                  {/* Photo 2: Official ID Card Photo */}
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 space-y-2">
                    <div className="font-semibold text-slate-800">
                      {t('Picha ya Kitambulisho (Mbele) *', 'ID Document Photo *')}
                    </div>
                    {idPhotoDataUrl ? (
                      <div className="flex items-center gap-3">
                        <img
                          src={idPhotoDataUrl}
                          alt="ID Document"
                          className="w-24 h-16 rounded-lg object-cover border border-slate-300 shrink-0"
                        />
                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold text-emerald-700">
                            {t('Kitambulisho kimepakiwa', 'ID photo uploaded')}
                          </div>
                          <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 cursor-pointer hover:bg-slate-100">
                            <Camera className="w-3.5 h-3.5" />
                            <span>{t('Badili Picha', 'Change')}</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              onChange={(e) => void handleSelectPhoto('ID', e)}
                              className="hidden"
                            />
                          </label>
                        </div>
                      </div>
                    ) : (
                      <label className="flex items-center justify-center gap-2 min-h-[54px] px-3 rounded-lg bg-white border border-slate-300 hover:border-[#071942] text-xs font-semibold text-[#071942] cursor-pointer transition-colors">
                        {processingPhoto === 'ID' ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <FileBadge2 className="w-4 h-4 text-amber-600" />
                        )}
                        <span>{t('Chagua / Piga Picha ya ID', 'Upload / Photo ID Card')}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handleSelectPhoto('ID', e)}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>

                  {/* Photo 3: Certificate (Optional - DLDM / Academic / Professional) */}
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 space-y-2 sm:col-span-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-slate-800">
                        {t(
                          'Picha ya Cheti (DLDM / Elimu / Ujuzi — Hiari)',
                          'Certificate Photo (DLDM / Education / Trade — Optional)'
                        )}
                      </div>
                      {certificatePhotoDataUrl && (
                        <button
                          type="button"
                          onClick={() => setCertificatePhotoDataUrl('')}
                          className="text-[11px] text-rose-700 font-semibold hover:underline cursor-pointer"
                        >
                          {t('Ondoa', 'Remove')}
                        </button>
                      )}
                    </div>
                    {certificatePhotoDataUrl ? (
                      <div className="flex items-center gap-3">
                        <img
                          src={certificatePhotoDataUrl}
                          alt="Certificate"
                          className="w-24 h-16 rounded-lg object-cover border border-slate-300 shrink-0"
                        />
                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold text-emerald-700">
                            {t('Cheti kimepakiwa tayari', 'Certificate photo uploaded')}
                          </div>
                          <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 cursor-pointer hover:bg-slate-100">
                            <Camera className="w-3.5 h-3.5" />
                            <span>{t('Badili Picha ya Cheti', 'Change Certificate')}</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              onChange={(e) => void handleSelectPhoto('CERT', e)}
                              className="hidden"
                            />
                          </label>
                        </div>
                      </div>
                    ) : (
                      <label className="flex items-center justify-center gap-2 min-h-[48px] px-3 rounded-lg bg-white border border-slate-300 hover:border-[#071942] text-xs font-semibold text-[#071942] cursor-pointer transition-colors">
                        {processingPhoto === 'CERT' ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <FileText className="w-4 h-4 text-amber-600" />
                        )}
                        <span>
                          {t(
                            'Pakia Picha ya Cheti (kama una cheti cha DLDM, chuo au Form IV)',
                            'Upload Certificate Photo (DLDM, College, or School Certificate)'
                          )}
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handleSelectPhoto('CERT', e)}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 5: Taarifa za Mdhamini (Guarantor) */}
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 space-y-3">
                <div className="flex items-center gap-2 font-display font-bold text-sm text-[#071942]">
                  <Phone className="w-4 h-4 text-amber-600" />
                  <span>{t('7. Taarifa za Mdhamini (Guarantor / Referee — Lazima)', '7. Guarantor / Referee Details (Mandatory)')}</span>
                </div>
                <p className="text-[11px] text-slate-600">
                  {t(
                    'Kwa taratibu bora za ajira na uaminifu wa fedha/mali, weka taarifa za mdhamini anayekufahamu vyema (Mzazi, Mlezi, Kiongozi wa Mtaa, au Mwajiri wa Zamani).',
                    'Provide a verifiable guarantor who knows you well (Parent, Guardian, Street Leader, or Former Employer).'
                  )}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Jina Kamili la Mdhamini *', 'Guarantor Full Name *')}</span>
                    <input
                      required
                      type="text"
                      value={guarantorName}
                      onChange={(e) => setGuarantorName(e.target.value)}
                      placeholder="Mfano: Marco Bandihai"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Simu ya Mdhamini *', 'Guarantor Phone *')}</span>
                    <input
                      required
                      type="tel"
                      value={guarantorPhone}
                      onChange={(e) => setGuarantorPhone(e.target.value)}
                      placeholder="07XX XXX XXX"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Uhusiano na Mdhamini *', 'Relationship *')}</span>
                    <input
                      required
                      list="avalon-guarantor-rel"
                      value={guarantorRelationship}
                      onChange={(e) => setGuarantorRelationship(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    />
                    <datalist id="avalon-guarantor-rel">
                      <option value="Mzazi / Mlezi" />
                      <option value="Kaka / Dada / Ndugu wa Karibu" />
                      <option value="Mwenyekiti wa Mtaa / Kijiji" />
                      <option value="Mwajiri wa Zamani" />
                      <option value="Kiongozi wa Dini" />
                    </datalist>
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Kazi ya Mdhamini', 'Guarantor Occupation')}</span>
                    <input
                      type="text"
                      value={guarantorOccupation}
                      onChange={(e) => setGuarantorOccupation(e.target.value)}
                      placeholder="Mfano: Mfanyabiashara / Mwalimu / Mtumishi"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1 sm:col-span-2">
                    <span className="font-semibold text-slate-700">{t('Anwani & Makazi ya Mdhamini *', 'Guarantor Address *')}</span>
                    <input
                      required
                      type="text"
                      value={guarantorAddress}
                      onChange={(e) => setGuarantorAddress(e.target.value)}
                      placeholder="Mtaa, Kata, Wilaya anapoishi mdhamini"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">
                      {t('Namba ya NIDA/ID ya Mdhamini', 'Guarantor ID No. (Optional)')}
                    </span>
                    <div className="flex gap-1.5">
                      <select
                        value={guarantorIdType}
                        onChange={(e) => setGuarantorIdType(e.target.value as ApplicantIdType | '')}
                        className="px-2 py-2.5 rounded-lg border border-slate-300 bg-white text-[11px] text-slate-800 shrink-0"
                      >
                        <option value="NIDA">NIDA</option>
                        <option value="VOTER_ID">Kura</option>
                        <option value="">-</option>
                      </select>
                      <input
                        type="text"
                        value={guarantorIdNumber}
                        onChange={(e) => setGuarantorIdNumber(e.target.value)}
                        placeholder="Hiari"
                        className="w-full min-w-0 px-2.5 py-2.5 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                      />
                    </div>
                  </label>
                </div>
              </div>

              {/* Section 6: Declaration */}
              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={declarationAccepted}
                  onChange={(e) => setDeclarationAccepted(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#071942] shrink-0"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  {t(
                    'Nathibitisha kuwa taarifa zote, picha yangu, kitambulisho na taarifa za mdhamini nilizotoa ni za kweli na sahihi. Naridhia AVALON INVESTMENT kuhakiki taarifa hizi na kuwasiliana na mdhamini wangu wakati wa mchakato wa ajira.',
                    'I declare that all submitted details, photos, ID document, and guarantor information are accurate and consent to verification during recruitment.'
                  )}
                </span>
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting || processingPhoto !== null}
                  className="min-h-[44px] px-6 rounded-xl bg-[#071942] hover:bg-[#0d2763] disabled:opacity-60 text-amber-300 font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>
                    {submitting
                      ? t('Inatuma Maombi...', 'Submitting...')
                      : t('Tuma Maombi ya Kazi', 'Submit Job Application')}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
