import crypto from 'node:crypto';
import type express from 'express';
import {
  appendMoneyAuditDirect,
  buildDefaultEmploymentContractTemplate,
  deleteCompliancePermit,
  deleteContractLossIncident,
  deleteEmploymentContract,
  deleteJobApplication,
  getBranchAndBusinessNamesLight,
  getCompliancePermitById,
  getContractLossIncidentById,
  getEmploymentContractById,
  getEmploymentContractTemplate,
  getJobApplicationById,
  getJobApplicationByReference,
  getStoredUsers,
  listCompliancePermits,
  listContractLossIncidents,
  listEmploymentContracts,
  listJobApplications,
  updateEmploymentContractTemplate,
  upsertCompliancePermit,
  upsertContractLossIncident,
  upsertEmploymentContract,
  upsertJobApplication,
  upsertStoredUser,
  withDbTransaction,
} from '../db/sqliteStore.ts';
import type {
  ApplicantIdType,
  CompliancePermitCategory,
  CompliancePermitRecord,
  ContractClauseItem,
  ContractDeductionEntry,
  ContractLossIncident,
  ContractLossStatus,
  ContractRecoveryMode,
  EmploymentContract,
  EmploymentContractStatus,
  EmploymentContractTemplate,
  EmploymentContractType,
  JobApplicationRecord,
  JobApplicationStatus,
  JobScreeningAnswer,
} from '../contractTypes.ts';
import { getDefaultPermissionsForRole } from '../data/businessDemoData.ts';
import {
  AVALON_TEMP_PO_BOX,
  detectScreeningSector,
  getScreeningQuestionsForPosition,
} from '../utils/jobScreening.ts';
import type { UserAccount, UserRole } from '../types.ts';
import { resolveClientIp } from './authSecurity.ts';

interface AuthedRequest extends express.Request {
  authUser?: UserAccount;
  authDeviceId?: string;
}

type RequireAuthMiddleware = (
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
) => void;

function asStr(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function sanitizeText(val: unknown, maxLen = 240): string {
  return asStr(val).replace(/[<>]/g, '').trim().slice(0, maxLen);
}

function sanitizeSignatureDataUrl(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = asStr(raw).trim();
  if (!s) return null;
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s)) {
    throw new Error('Muundo wa sahihi si sahihi (lazima iwe PNG).');
  }
  if (s.length > 260_000) {
    throw new Error('Ukubwa wa sahihi umezidi kiwango kinachoruhusiwa.');
  }
  return s;
}

function sanitizeContractStatus(raw: unknown): EmploymentContractStatus | null {
  const s = asStr(raw).trim().toUpperCase();
  if (
    s === 'DRAFT' ||
    s === 'PENDING_SIGNATURE' ||
    s === 'ACTIVE' ||
    s === 'SUSPENDED' ||
    s === 'LEGAL_ACTION' ||
    s === 'TERMINATED'
  ) {
    return s;
  }
  return null;
}

function sanitizeContractType(raw: unknown): EmploymentContractType {
  const s = asStr(raw).trim().toUpperCase();
  if (
    s === 'PERMANENT' ||
    s === 'FIXED_TERM' ||
    s === 'PROBATION' ||
    s === 'TASK_BASED'
  ) {
    return s;
  }
  return 'PERMANENT';
}

function sanitizeRecoveryMode(raw: unknown): ContractRecoveryMode {
  const s = asStr(raw).trim().toUpperCase();
  if (
    s === 'SALARY_DEDUCTION' ||
    s === 'DIRECT_REPAYMENT' ||
    s === 'POLICE_AND_COURT' ||
    s === 'HYBRID'
  ) {
    return s;
  }
  return 'SALARY_DEDUCTION';
}

function sanitizeLossStatus(raw: unknown): ContractLossStatus | null {
  const s = asStr(raw).trim().toUpperCase();
  if (
    s === 'OPEN' ||
    s === 'DEDUCTING_SALARY' ||
    s === 'LEGAL_ESCALATED' ||
    s === 'SETTLED'
  ) {
    return s;
  }
  return null;
}

function sanitizeClauses(raw: unknown): ContractClauseItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ContractClauseItem[] = [];
  for (let i = 0; i < Math.min(raw.length, 15); i += 1) {
    const row = raw[i] as Record<string, unknown> | undefined;
    if (!row || typeof row !== 'object') continue;
    const titleSw = sanitizeText(row.titleSw, 180);
    const bodySw = sanitizeText(row.bodySw, 2500);
    if (!titleSw || !bodySw) continue;
    out.push({
      id: sanitizeText(row.id, 60) || `cl-${i + 1}`,
      number: sanitizeText(row.number, 10) || String(i + 1),
      titleSw,
      titleEn: sanitizeText(row.titleEn, 180) || titleSw,
      bodySw,
      bodyEn: sanitizeText(row.bodyEn, 2500) || bodySw,
    });
  }
  return out;
}

function generateContractNumber(): string {
  const yr = new Date().getFullYear();
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `AVL-EMP-${yr}-${suffix}`;
}

function requireOwner(req: AuthedRequest, res: express.Response): UserAccount | null {
  const user = req.authUser;
  if (!user || user.role !== 'OWNER') {
    res.status(403).json({
      error: 'Moduli hii ya Mikataba ya Ajira na Sheria inapatikana kwa Owner pekee.',
    });
    return null;
  }
  return user;
}

const jobAppRateBuckets = new Map<string, number[]>();

function checkJobAppRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  if (jobAppRateBuckets.size > 2000) {
    for (const [k, list] of jobAppRateBuckets.entries()) {
      const fresh = list.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) jobAppRateBuckets.delete(k);
      else jobAppRateBuckets.set(k, fresh);
    }
  }
  const existing = (jobAppRateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (existing.length >= maxRequests) {
    jobAppRateBuckets.set(key, existing);
    return false;
  }
  existing.push(now);
  jobAppRateBuckets.set(key, existing);
  return true;
}

function sanitizeApplicantIdType(raw: unknown): ApplicantIdType | null {
  const s = asStr(raw).trim().toUpperCase();
  if (
    s === 'NIDA' ||
    s === 'VOTER_ID' ||
    s === 'DRIVING_LICENSE' ||
    s === 'PASSPORT' ||
    s === 'ZANZIBAR_ID'
  ) {
    return s;
  }
  return null;
}

function sanitizeJobAppStatus(raw: unknown): JobApplicationStatus | null {
  const s = asStr(raw).trim().toUpperCase();
  if (
    s === 'PENDING' ||
    s === 'SHORTLISTED' ||
    s === 'INTERVIEW_CALLED' ||
    s === 'HIRED' ||
    s === 'REJECTED'
  ) {
    return s;
  }
  return null;
}

function sanitizeApplicantImageDataUrl(raw: unknown, label: string): string {
  const s = asStr(raw).trim();
  if (!s) {
    throw new Error(`Tafadhali pakia ${label}.`);
  }
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) {
    throw new Error(`Muundo wa ${label} si sahihi (tumia JPG, PNG au WebP).`);
  }
  if (s.length > 380_000) {
    throw new Error(`Ukubwa wa ${label} umezidi kiwango kinachoruhusiwa.`);
  }
  return s;
}

function normalizePhoneDigits(phone: string): string {
  return phone.replace(/\D+/g, '');
}

function generateApplicationReference(): string {
  const yr = new Date().getFullYear();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5);
  return `AVL-AJIRA-${yr}-${suffix}`;
}

export function registerEmploymentContractsRoutes(
  app: express.Express,
  requireAuth: RequireAuthMiddleware
): void {
  // 0A. Public Job Application Submission (Website Landing -> Hiring Box)
  app.post('/api/public/job-applications', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkJobAppRateLimit(`job-apply:${ip}`, 8, 60 * 60_000)) {
      res.status(429).json({
        error: 'Umetuma maombi mengi kwa muda mfupi. Tafadhali jaribu tena baada ya muda.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const fullName = sanitizeText(body.fullName, 120);
    const phone = sanitizeText(body.phone, 40);
    const phoneDigits = normalizePhoneDigits(phone);
    const email = sanitizeText(body.email, 120);
    const genderRaw = asStr(body.gender).trim().toUpperCase();
    const gender: JobApplicationRecord['gender'] =
      genderRaw === 'MALE' || genderRaw === 'FEMALE' ? genderRaw : 'UNSPECIFIED';
    const dateOfBirth = sanitizeText(body.dateOfBirth, 24);
    const regionDistrict = sanitizeText(body.regionDistrict, 120);
    const wardStreet = sanitizeText(body.wardStreet, 140);
    const physicalAddress = sanitizeText(body.physicalAddress, 260);
    const positionApplied = sanitizeText(body.positionApplied, 120);
    const preferredLocation = sanitizeText(body.preferredLocation, 140);
    const educationLevel = sanitizeText(body.educationLevel, 100);
    const skillsSummary = sanitizeText(body.skillsSummary, 1000);
    const experienceSummary = sanitizeText(body.experienceSummary, 1000);
    const motivationNote = sanitizeText(body.motivationNote, 800);
    const applicationLetterSubject =
      sanitizeText(body.applicationLetterSubject, 180) ||
      `YAH: MAOMBI YA KAZI YA ${positionApplied.toUpperCase()}`;
    const applicationLetterBody = sanitizeText(body.applicationLetterBody, 4500);
    const screeningSector = detectScreeningSector(positionApplied);
    const expectedQuestions = getScreeningQuestionsForPosition(positionApplied).questions;

    const rawAnswers = Array.isArray(body.screeningAnswers) ? body.screeningAnswers : [];
    const screeningAnswers: JobScreeningAnswer[] = [];
    for (let i = 0; i < Math.min(rawAnswers.length, 8); i += 1) {
      const item = rawAnswers[i] as Record<string, unknown> | undefined;
      if (!item || typeof item !== 'object') continue;
      const qId = sanitizeText(item.questionId, 60);
      const ans = sanitizeText(item.answer, 1200);
      const def = expectedQuestions.find((q) => q.id === qId);
      const qSw = def ? def.promptSw : sanitizeText(item.questionSw, 400);
      const qEn = def ? def.promptEn : sanitizeText(item.questionEn, 400) || qSw;
      if (!qSw || !ans) continue;
      screeningAnswers.push({
        questionId: qId || `q-${i + 1}`,
        questionSw: qSw,
        questionEn: qEn,
        answer: ans,
      });
    }

    const idType = sanitizeApplicantIdType(body.idType);
    const idNumber = sanitizeText(body.idNumber, 60).toUpperCase();

    const guarantorName = sanitizeText(body.guarantorName, 120);
    const guarantorPhone = sanitizeText(body.guarantorPhone, 40);
    const guarantorPhoneDigits = normalizePhoneDigits(guarantorPhone);
    const guarantorRelationship = sanitizeText(body.guarantorRelationship, 80);
    const guarantorOccupation = sanitizeText(body.guarantorOccupation, 120);
    const guarantorAddress = sanitizeText(body.guarantorAddress, 220);
    const guarantorIdType = sanitizeApplicantIdType(body.guarantorIdType) || '';
    const guarantorIdNumber = sanitizeText(body.guarantorIdNumber, 60).toUpperCase();
    const declarationAccepted = body.declarationAccepted === true;

    if (fullName.length < 3) {
      res.status(400).json({ error: 'Weka jina lako kamili (angalau herufi 3).' });
      return;
    }
    if (phoneDigits.length < 9) {
      res.status(400).json({ error: 'Weka namba sahihi ya simu ya mwombaji.' });
      return;
    }
    if (regionDistrict.length < 2 || physicalAddress.length < 4) {
      res.status(400).json({
        error: 'Weka Mkoa/Wilaya na anwani ya makazi unapoishi kwa uwazi.',
      });
      return;
    }
    if (positionApplied.length < 2) {
      res.status(400).json({ error: 'Chagua au andika nafasi ya kazi unayoomba.' });
      return;
    }
    if (skillsSummary.length < 4) {
      res.status(400).json({ error: 'Eleza ujuzi wako au kazi unazoweza kufanya.' });
      return;
    }
    if (applicationLetterBody.length < 40) {
      res.status(400).json({
        error: 'Tafadhali andika barua ya maombi ya kazi (angalau maneno machache/herufi 40) ikienda S.L.P. 0.',
      });
      return;
    }
    if (screeningAnswers.length < 2) {
      res.status(400).json({
        error: 'Tafadhali jibu maswali ya udadisi kuhusu uelewa wa biashara unayoomba.',
      });
      return;
    }
    if (!idType || idNumber.length < 5) {
      res.status(400).json({
        error: 'Chagua aina ya kitambulisho (NIDA/Mpiga Kura/Leseni/Pasipoti) na uweke namba yake sahihi.',
      });
      return;
    }
    if (guarantorName.length < 3 || guarantorPhoneDigits.length < 9) {
      res.status(400).json({
        error: 'Taarifa za Mdhamini ni lazima: weka jina kamili na namba ya simu ya mdhamini.',
      });
      return;
    }
    if (guarantorRelationship.length < 2 || guarantorAddress.length < 3) {
      res.status(400).json({
        error: 'Weka uhusiano wako na mdhamini pamoja na anwani ya makazi ya mdhamini.',
      });
      return;
    }
    if (!declarationAccepted) {
      res.status(400).json({
        error: 'Thibitisha kuwa taarifa ulizojaza ni sahihi kabla ya kutuma maombi.',
      });
      return;
    }

    let applicantPhotoDataUrl = '';
    let idPhotoDataUrl = '';
    let certificatePhotoDataUrl = '';
    try {
      applicantPhotoDataUrl = sanitizeApplicantImageDataUrl(
        body.applicantPhotoDataUrl,
        'picha yako (Passport / Uso)'
      );
      idPhotoDataUrl = sanitizeApplicantImageDataUrl(
        body.idPhotoDataUrl,
        'picha ya kitambulisho chako'
      );
      if (typeof body.certificatePhotoDataUrl === 'string' && body.certificatePhotoDataUrl.trim()) {
        certificatePhotoDataUrl = sanitizeApplicantImageDataUrl(
          body.certificatePhotoDataUrl,
          'picha ya cheti chako'
        );
      }
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Picha hazikukubalika.',
      });
      return;
    }

    // Short duplicate submission protection (same phone + position within 2 minutes)
    const nowMs = Date.now();
    const recentDup = listJobApplications().find((item) => {
      const createdMs = new Date(item.createdAt).getTime();
      return (
        Number.isFinite(createdMs) &&
        nowMs - createdMs < 2 * 60_000 &&
        normalizePhoneDigits(item.phone).slice(-9) === phoneDigits.slice(-9) &&
        item.positionApplied.toLowerCase() === positionApplied.toLowerCase()
      );
    });
    if (recentDup) {
      res.status(409).json({
        error: `Maombi yako (${recentDup.referenceCode}) tayari yamepokelewa hivi punde. Tunza namba yako ya kumbukumbu.`,
        referenceCode: recentDup.referenceCode,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    let referenceCode = generateApplicationReference();
    while (getJobApplicationByReference(referenceCode)) {
      referenceCode = generateApplicationReference();
    }

    const record: JobApplicationRecord = {
      id: `jobapp-${crypto.randomUUID().slice(0, 12)}`,
      referenceCode,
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
      applicationLetterSubject,
      applicationLetterBody,
      screeningSector,
      screeningAnswers,
      idType,
      idNumber,
      applicantPhotoDataUrl,
      idPhotoDataUrl,
      ...(certificatePhotoDataUrl ? { certificatePhotoDataUrl } : {}),
      guarantorName,
      guarantorPhone,
      guarantorRelationship,
      guarantorOccupation,
      guarantorAddress,
      guarantorIdType,
      guarantorIdNumber,
      declarationAccepted: true,
      status: 'PENDING',
      interviewDate: '',
      interviewTime: '',
      interviewVenue: '',
      ownerNotes: '',
      rejectionReason: '',
      linkedContractId: null,
      reviewedBy: null,
      reviewedAt: null,
      submittedIp: ip,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const saved = upsertJobApplication(record);
    res.status(201).json({
      ok: true,
      referenceCode: saved.referenceCode,
      fullName: saved.fullName,
      positionApplied: saved.positionApplied,
      preferredLocation: saved.preferredLocation,
      status: saved.status,
      createdAt: saved.createdAt,
    });
  });

  // 0B. Public Application Status Tracker (requires BOTH referenceCode and last 9 digits of phone)
  app.get('/api/public/job-applications/status', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkJobAppRateLimit(`job-status:${ip}`, 25, 15 * 60_000)) {
      res.status(429).json({
        error: 'Majaribio mengi sana. Subiri kidogo kabla ya kuangalia tena.',
      });
      return;
    }

    const ref = sanitizeText(req.query.ref, 40).toUpperCase();
    const phoneDigits = normalizePhoneDigits(asStr(req.query.phone));
    if (!ref || phoneDigits.length < 9) {
      res.status(400).json({
        error: 'Weka namba ya maombi (AVL-AJIRA-...) na namba yako ya simu.',
      });
      return;
    }

    const found = getJobApplicationByReference(ref);
    if (!found || normalizePhoneDigits(found.phone).slice(-9) !== phoneDigits.slice(-9)) {
      res.status(404).json({
        error: 'Maombi hayakupatikana kwa namba hizo. Hakikisha namba ya maombi na simu ni sahihi.',
      });
      return;
    }

    // Never expose ID numbers, photos, addresses, or guarantor PII on public status check
    res.json({
      ok: true,
      referenceCode: found.referenceCode,
      fullName: found.fullName,
      positionApplied: found.positionApplied,
      preferredLocation: found.preferredLocation,
      status: found.status,
      interviewDate: found.status === 'INTERVIEW_CALLED' ? found.interviewDate : '',
      interviewTime: found.status === 'INTERVIEW_CALLED' ? found.interviewTime : '',
      interviewVenue: found.status === 'INTERVIEW_CALLED' ? found.interviewVenue : '',
      rejectionReason: found.status === 'REJECTED' ? found.rejectionReason : '',
      createdAt: found.createdAt,
      updatedAt: found.updatedAt,
    });
  });

  // 1. Get full Owner contracts state (Master Template, All Contracts, Loss Incidents, Job Applications, Compliance Permits)
  app.get('/api/owner/contracts/state', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    res.json({
      template: getEmploymentContractTemplate(),
      contracts: listEmploymentContracts(),
      incidents: listContractLossIncidents(),
      applications: listJobApplications(),
      permits: listCompliancePermits(),
    });
  });

  // 1B. List Job Applications (Owner only)
  app.get('/api/owner/contracts/applications', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    res.json({
      ok: true,
      applications: listJobApplications(),
    });
  });

  // 1C. Review / Decide on a Job Application (Shortlist, Call for Interview, Hire, Reject)
  app.patch('/api/owner/contracts/applications/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;

    const appId = asStr(req.params.id).trim();
    const existing = getJobApplicationById(appId);
    if (!existing) {
      res.status(404).json({ error: 'Ombi la kazi halikupatikana.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const nextStatus = sanitizeJobAppStatus(body.status) || existing.status;
    const nowIso = new Date().toISOString();

    const updated: JobApplicationRecord = {
      ...existing,
      status: nextStatus,
      interviewDate:
        body.interviewDate !== undefined
          ? sanitizeText(body.interviewDate, 32)
          : existing.interviewDate,
      interviewTime:
        body.interviewTime !== undefined
          ? sanitizeText(body.interviewTime, 32)
          : existing.interviewTime,
      interviewVenue:
        body.interviewVenue !== undefined
          ? sanitizeText(body.interviewVenue, 180)
          : existing.interviewVenue,
      ownerNotes:
        body.ownerNotes !== undefined
          ? sanitizeText(body.ownerNotes, 800)
          : existing.ownerNotes,
      rejectionReason:
        body.rejectionReason !== undefined
          ? sanitizeText(body.rejectionReason, 500)
          : existing.rejectionReason,
      linkedContractId:
        body.linkedContractId !== undefined
          ? sanitizeText(body.linkedContractId, 80) || null
          : existing.linkedContractId,
      reviewedBy: user.name,
      reviewedAt: nowIso,
      updatedAt: nowIso,
    };

    const saved = upsertJobApplication(updated);
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: req.authDeviceId || user.deviceId,
      action: 'SETTINGS_UPDATED',
      summary: `Job application ${saved.referenceCode} (${saved.fullName}) updated to ${saved.status}`,
      severity: 'INFO',
    });

    res.json({ ok: true, application: saved });
  });

  // 1D. Delete Job Application (Owner only)
  app.delete('/api/owner/contracts/applications/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    const appId = asStr(req.params.id).trim();
    const existing = getJobApplicationById(appId);
    const deleted = deleteJobApplication(appId);
    if (!deleted) {
      res.status(404).json({ error: 'Ombi la kazi halikupatikana.' });
      return;
    }
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: req.authDeviceId || user.deviceId,
      action: 'SETTINGS_UPDATED',
      summary: `Owner deleted job application ${existing?.referenceCode || appId}`,
      severity: 'INFO',
    });
    res.json({ ok: true, deletedId: appId });
  });

  // 1E. One-Click Hire & Provision Staff Login Account carrying full KYC & Photos (Owner only)
  app.post('/api/owner/contracts/applications/:id/hire-staff', requireAuth, (req: AuthedRequest, res) => {
    const actor = requireOwner(req, res);
    if (!actor) return;

    const appId = asStr(req.params.id).trim();
    const existing = getJobApplicationById(appId);
    if (!existing) {
      res.status(404).json({ error: 'Ombi la kazi halikupatikana.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const name = sanitizeText(body.name, 120) || existing.fullName;
    const email = (asStr(body.email).trim() || existing.email || '').toLowerCase();
    const username = asStr(body.username).trim().toLowerCase() || undefined;
    const phone = sanitizeText(body.phone, 40) || existing.phone || undefined;
    const title = sanitizeText(body.title, 100) || existing.positionApplied || 'Staff';
    const roleRaw = (asStr(body.role).trim().toUpperCase() || 'CASHIER') as UserRole;
    const moduleRaw = (asStr(body.moduleAccess).trim().toUpperCase() ||
      'BUSINESS') as 'MONEY_SERVICES' | 'BUSINESS' | 'BOTH' | 'HOTSPOT_WIFI';
    const accessCode = asStr(body.accessCode).trim();
    const branchIdInput = asStr(body.branchId).trim() || null;
    const businessIdInput = asStr(body.businessId).trim() || null;
    const assignedBranchIdsInput = Array.isArray(body.assignedBranchIds)
      ? body.assignedBranchIds.filter(
          (x): x is string => typeof x === 'string' && x.trim().length > 0
        )
      : [];

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Barua pepe sahihi ya mfanyakazi inahitajika kwa ajili ya kuingia.' });
      return;
    }
    if (
      roleRaw !== 'BUSINESS_MANAGER' &&
      roleRaw !== 'MANAGER' &&
      roleRaw !== 'CASHIER' &&
      roleRaw !== 'AUDITOR'
    ) {
      res.status(400).json({ error: 'Cheo cha akaunti hakitambuliki.' });
      return;
    }
    if (
      moduleRaw !== 'MONEY_SERVICES' &&
      moduleRaw !== 'BUSINESS' &&
      moduleRaw !== 'BOTH' &&
      moduleRaw !== 'HOTSPOT_WIFI'
    ) {
      res.status(400).json({ error: 'Moduli ya akaunti si sahihi.' });
      return;
    }
    if (accessCode.length < 8) {
      res.status(400).json({ error: 'Namba ya siri (Access Code) lazima iwe angalau herufi/tarakimu 8.' });
      return;
    }

    const existingUsers = getStoredUsers();
    if (
      existingUsers.some(
        (u) =>
          u.profile.email.toLowerCase() === email ||
          (username && u.profile.username?.toLowerCase() === username)
      )
    ) {
      res.status(409).json({
        error: 'Barua pepe au jina la mtumiaji (username) tayari linatumika na mfanyakazi mwingine.',
      });
      return;
    }

    const lightLookup = getBranchAndBusinessNamesLight();
    const moneyBranch = branchIdInput
      ? lightLookup.moneyBranches.find((b) => b.id === branchIdInput)
      : undefined;
    const bizBranch = branchIdInput
      ? lightLookup.bizBranches.find((b) => b.id === branchIdInput)
      : undefined;
    const assignedBizBranch = assignedBranchIdsInput
      .map((id) => lightLookup.bizBranches.find((b) => b.id === id))
      .find((b) => Boolean(b));

    const resolvedBusinessId =
      moduleRaw === 'MONEY_SERVICES' || moduleRaw === 'HOTSPOT_WIFI'
        ? null
        : bizBranch
        ? bizBranch.businessId
        : businessIdInput || assignedBizBranch?.businessId || null;

    const biz = resolvedBusinessId
      ? lightLookup.businesses.find((b) => b.id === resolvedBusinessId)
      : undefined;

    const branchName =
      moneyBranch?.name ||
      bizBranch?.name ||
      biz?.name ||
      (roleRaw === 'AUDITOR' ? 'Matawi Yote' : 'Tawi Kuu');

    const addressJoined = [existing.physicalAddress, existing.wardStreet]
      .filter(Boolean)
      .join(', ')
      .slice(0, 180);

    const newStaffId = `usr-staff-${crypto.randomBytes(6).toString('hex')}`;
    const staffProfile: UserAccount = {
      id: newStaffId,
      name,
      email,
      ...(username ? { username } : {}),
      ...(phone ? { phone } : {}),
      ...(existing.applicantPhotoDataUrl ? { avatarUrl: existing.applicantPhotoDataUrl } : {}),
      ...(existing.dateOfBirth ? { dob: existing.dateOfBirth } : {}),
      ...(existing.idType ? { idType: existing.idType } : {}),
      ...(existing.idNumber ? { idNumber: existing.idNumber } : {}),
      ...(existing.idPhotoDataUrl ? { idPhotoUrl: existing.idPhotoDataUrl } : {}),
      ...(existing.certificatePhotoDataUrl
        ? { certificatePhotoUrl: existing.certificatePhotoDataUrl }
        : {}),
      ...(addressJoined ? { address: addressJoined } : {}),
      ...(existing.regionDistrict ? { region: existing.regionDistrict } : {}),
      ...(existing.guarantorName ? { guarantorName: existing.guarantorName } : {}),
      ...(existing.guarantorPhone ? { guarantorPhone: existing.guarantorPhone } : {}),
      ...(existing.guarantorRelationship
        ? { guarantorRelation: existing.guarantorRelationship }
        : {}),
      ...(existing.guarantorAddress ? { guarantorAddress: existing.guarantorAddress } : {}),
      ...(existing.guarantorIdNumber ? { guarantorIdNumber: existing.guarantorIdNumber } : {}),
      role: roleRaw,
      branchId: branchIdInput,
      branchName,
      deviceId: `DEV-${roleRaw.slice(0, 3)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      title,
      moduleAccess: moduleRaw,
      ...(resolvedBusinessId ? { businessId: resolvedBusinessId } : {}),
      ...(biz ? { businessName: biz.name } : {}),
      ...(assignedBranchIdsInput.length > 0 ? { assignedBranchIds: assignedBranchIdsInput } : {}),
      permissions: getDefaultPermissionsForRole(roleRaw),
      active: true,
    };

    const nowIso = new Date().toISOString();
    const result = withDbTransaction(() => {
      const created = upsertStoredUser(staffProfile, accessCode, {
        isDemoAccount: false,
        createdBy: actor.id,
      });
      const updatedApp = upsertJobApplication({
        ...existing,
        status: 'HIRED',
        linkedStaffUserId: created.id,
        reviewedBy: actor.name,
        reviewedAt: nowIso,
        updatedAt: nowIso,
      });
      return { created, updatedApp };
    });

    appendMoneyAuditDirect({
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      branchId: result.created.branchId || 'ALL',
      deviceId: req.authDeviceId || actor.deviceId,
      action: 'BRANCH_CREATED',
      summary: `Hired applicant ${existing.referenceCode} (${result.created.name}) -> provisioned ${result.created.role} login with full KYC`,
      severity: 'INFO',
    });

    res.status(201).json({
      ok: true,
      staff: result.created,
      application: result.updatedApp,
    });
  });

  // 2. Update or Reset Master Universal Contract Template
  app.put('/api/owner/contracts/template', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (body.resetToDefault === true) {
      const def = buildDefaultEmploymentContractTemplate();
      const saved = updateEmploymentContractTemplate(def);
      res.json({ ok: true, template: saved });
      return;
    }

    try {
      const cur = getEmploymentContractTemplate();
      const clauses = sanitizeClauses(body.clauses);
      const maxPctRaw = Number(body.defaultMaxMonthlyDeductionPct ?? cur.defaultMaxMonthlyDeductionPct);
      const probRaw = Number(body.defaultProbationMonths ?? cur.defaultProbationMonths);
      const noticeRaw = Number(body.defaultNoticeDays ?? cur.defaultNoticeDays);

      const defaultSig =
        body.defaultEmployerSignatureDataUrl !== undefined
          ? sanitizeSignatureDataUrl(body.defaultEmployerSignatureDataUrl)
          : cur.defaultEmployerSignatureDataUrl;

      const updated: EmploymentContractTemplate = {
        companyLegalName:
          sanitizeText(body.companyLegalName, 120) || cur.companyLegalName,
        companyRegistrationNote:
          sanitizeText(body.companyRegistrationNote, 240) || cur.companyRegistrationNote,
        employerRepresentativeTitle:
          sanitizeText(body.employerRepresentativeTitle, 140) ||
          cur.employerRepresentativeTitle,
        jurisdictionCity:
          sanitizeText(body.jurisdictionCity, 120) || cur.jurisdictionCity,
        governingLawTextSw:
          sanitizeText(body.governingLawTextSw, 1200) || cur.governingLawTextSw,
        governingLawTextEn:
          sanitizeText(body.governingLawTextEn, 1200) || cur.governingLawTextEn,
        defaultProbationMonths: Number.isFinite(probRaw)
          ? Math.max(0, Math.min(12, Math.round(probRaw)))
          : cur.defaultProbationMonths,
        defaultNoticeDays: Number.isFinite(noticeRaw)
          ? Math.max(1, Math.min(90, Math.round(noticeRaw)))
          : cur.defaultNoticeDays,
        defaultMaxMonthlyDeductionPct: Number.isFinite(maxPctRaw)
          ? Math.max(5, Math.min(100, Math.round(maxPctRaw)))
          : cur.defaultMaxMonthlyDeductionPct,
        defaultEmployerSignatureDataUrl: defaultSig,
        clauses: clauses.length > 0 ? clauses : cur.clauses,
        updatedAt: new Date().toISOString(),
      };

      const saved = updateEmploymentContractTemplate(updated);
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: req.authDeviceId || user.deviceId,
        action: 'SETTINGS_UPDATED',
        summary: `Owner updated Master Employment Contract Template (${saved.clauses.length} clauses)`,
        severity: 'INFO',
      });
      res.json({ ok: true, template: saved });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Imeshindwa kuhifadhi muundo wa mkataba mkuu.',
      });
    }
  });

  // 3. Create New Individual Employment Contract (Any Venture / Work / Branch)
  app.post('/api/owner/contracts', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const employeeName = sanitizeText(body.employeeName, 120);
    const ventureName = sanitizeText(body.ventureName, 140);
    const jobTitle = sanitizeText(body.jobTitle, 120);
    if (employeeName.length < 2) {
      res.status(400).json({ error: 'Jina kamili la mfanyakazi linahitajika.' });
      return;
    }
    if (ventureName.length < 2) {
      res.status(400).json({
        error: 'Taja kazi, mradi au biashara anakofanyia mfanyakazi.',
      });
      return;
    }
    if (jobTitle.length < 2) {
      res.status(400).json({ error: 'Cheo au majukumu ya kazi yanahitajika.' });
      return;
    }

    const salaryNum = Number(body.monthlySalaryTzs ?? 0);
    if (!Number.isFinite(salaryNum) || salaryNum < 0 || salaryNum > 500_000_000) {
      res.status(400).json({ error: 'Mshahara wa mwezi (TZS) si sahihi.' });
      return;
    }

    try {
      const tpl = getEmploymentContractTemplate();
      const nowIso = new Date().toISOString();
      const ownerSig =
        sanitizeSignatureDataUrl(body.ownerSignatureDataUrl) ||
        tpl.defaultEmployerSignatureDataUrl ||
        null;
      const empSig = sanitizeSignatureDataUrl(body.employeeSignatureDataUrl);

      const probNum = Number(body.probationMonths ?? tpl.defaultProbationMonths);
      const noticeNum = Number(body.noticeDays ?? tpl.defaultNoticeDays);
      const maxPctNum = Number(
        body.maxMonthlyDeductionPct ?? tpl.defaultMaxMonthlyDeductionPct
      );
      const customClauses = sanitizeClauses(body.clausesSnapshot);
      const explicitStatus = sanitizeContractStatus(body.status);

      const derivedStatus: EmploymentContractStatus =
        explicitStatus ||
        (ownerSig && empSig ? 'ACTIVE' : 'PENDING_SIGNATURE');

      const contract: EmploymentContract = {
        id: `ec-${crypto.randomUUID().slice(0, 12)}`,
        contractNumber: generateContractNumber(),
        employeeUserId: sanitizeText(body.employeeUserId, 80) || null,
        ventureCategory: sanitizeText(body.ventureCategory, 80) || 'Biashara / Mradi',
        ventureName,
        branchName: sanitizeText(body.branchName, 120) || ventureName,
        jobTitle,
        employeeName,
        employeePhone: sanitizeText(body.employeePhone, 40),
        employeeEmail: sanitizeText(body.employeeEmail, 120),
        nidaNumber: sanitizeText(body.nidaNumber, 40),
        physicalAddress: sanitizeText(body.physicalAddress, 200),
        emergencyContactName: sanitizeText(body.emergencyContactName, 120),
        emergencyContactPhone: sanitizeText(body.emergencyContactPhone, 40),
        guarantorName: sanitizeText(body.guarantorName, 120),
        guarantorPhone: sanitizeText(body.guarantorPhone, 40),
        guarantorNida: sanitizeText(body.guarantorNida, 40),
        guarantorRelation: sanitizeText(body.guarantorRelation, 80),
        contractType: sanitizeContractType(body.contractType),
        startDate: sanitizeText(body.startDate, 20) || nowIso.slice(0, 10),
        endDate: sanitizeText(body.endDate, 20) || null,
        probationMonths: Number.isFinite(probNum)
          ? Math.max(0, Math.min(12, Math.round(probNum)))
          : tpl.defaultProbationMonths,
        noticeDays: Number.isFinite(noticeNum)
          ? Math.max(1, Math.min(90, Math.round(noticeNum)))
          : tpl.defaultNoticeDays,
        monthlySalaryTzs: Math.round(salaryNum),
        deductionConsent:
          typeof body.deductionConsent === 'boolean' ? body.deductionConsent : true,
        maxMonthlyDeductionPct: Number.isFinite(maxPctNum)
          ? Math.max(5, Math.min(100, Math.round(maxPctNum)))
          : tpl.defaultMaxMonthlyDeductionPct,
        legalJurisdiction:
          sanitizeText(body.legalJurisdiction, 120) || tpl.jurisdictionCity,
        customTerms: sanitizeText(body.customTerms, 2000),
        clausesSnapshot: customClauses.length > 0 ? customClauses : tpl.clauses,
        ownerSignatureDataUrl: ownerSig,
        ownerSignedAt: ownerSig ? nowIso : null,
        employeeSignatureDataUrl: empSig,
        employeeSignedAt: empSig ? nowIso : null,
        guarantorSignedNote: sanitizeText(body.guarantorSignedNote, 240),
        status: derivedStatus,
        notes: sanitizeText(body.notes, 800),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const saved = upsertEmploymentContract(contract);
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: req.authDeviceId || user.deviceId,
        action: 'EMPLOYMENT_CONTRACT_SAVED',
        summary: `Created employment contract ${saved.contractNumber} for ${saved.employeeName} (${saved.ventureName} · ${saved.jobTitle})`,
        severity: 'INFO',
      });
      res.status(201).json({ ok: true, contract: saved });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Imeshindwa kuunda mkataba wa ajira.',
      });
    }
  });

  // 4. Update / Sign / Change Status of an Individual Contract
  app.patch('/api/owner/contracts/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;

    const id = asStr(req.params.id).trim();
    const existing = getEmploymentContractById(id);
    if (!existing) {
      res.status(404).json({ error: 'Mkataba haujapatikana.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    try {
      const nowIso = new Date().toISOString();
      const ownerSig =
        body.ownerSignatureDataUrl !== undefined
          ? sanitizeSignatureDataUrl(body.ownerSignatureDataUrl)
          : existing.ownerSignatureDataUrl;
      const empSig =
        body.employeeSignatureDataUrl !== undefined
          ? sanitizeSignatureDataUrl(body.employeeSignatureDataUrl)
          : existing.employeeSignatureDataUrl;

      const salaryNum =
        body.monthlySalaryTzs !== undefined
          ? Number(body.monthlySalaryTzs)
          : existing.monthlySalaryTzs;
      if (!Number.isFinite(salaryNum) || salaryNum < 0 || salaryNum > 500_000_000) {
        res.status(400).json({ error: 'Kiasi cha mshahara si sahihi.' });
        return;
      }

      const nextMaxPct =
        body.maxMonthlyDeductionPct !== undefined
          ? Math.max(
              5,
              Math.min(100, Math.round(Number(body.maxMonthlyDeductionPct) || 33))
            )
          : existing.maxMonthlyDeductionPct;

      const requestedStatus = sanitizeContractStatus(body.status);
      let nextStatus = requestedStatus || existing.status;
      if (
        !requestedStatus &&
        existing.status === 'PENDING_SIGNATURE' &&
        ownerSig &&
        empSig
      ) {
        nextStatus = 'ACTIVE';
      }

      const customClauses = sanitizeClauses(body.clausesSnapshot);

      const updated: EmploymentContract = {
        ...existing,
        employeeUserId:
          body.employeeUserId !== undefined
            ? sanitizeText(body.employeeUserId, 80) || null
            : existing.employeeUserId,
        ventureCategory:
          body.ventureCategory !== undefined
            ? sanitizeText(body.ventureCategory, 80) || existing.ventureCategory
            : existing.ventureCategory,
        ventureName:
          body.ventureName !== undefined
            ? sanitizeText(body.ventureName, 140) || existing.ventureName
            : existing.ventureName,
        branchName:
          body.branchName !== undefined
            ? sanitizeText(body.branchName, 120) || existing.branchName
            : existing.branchName,
        jobTitle:
          body.jobTitle !== undefined
            ? sanitizeText(body.jobTitle, 120) || existing.jobTitle
            : existing.jobTitle,
        employeeName:
          body.employeeName !== undefined
            ? sanitizeText(body.employeeName, 120) || existing.employeeName
            : existing.employeeName,
        employeePhone:
          body.employeePhone !== undefined
            ? sanitizeText(body.employeePhone, 40)
            : existing.employeePhone,
        employeeEmail:
          body.employeeEmail !== undefined
            ? sanitizeText(body.employeeEmail, 120)
            : existing.employeeEmail,
        nidaNumber:
          body.nidaNumber !== undefined
            ? sanitizeText(body.nidaNumber, 40)
            : existing.nidaNumber,
        physicalAddress:
          body.physicalAddress !== undefined
            ? sanitizeText(body.physicalAddress, 200)
            : existing.physicalAddress,
        emergencyContactName:
          body.emergencyContactName !== undefined
            ? sanitizeText(body.emergencyContactName, 120)
            : existing.emergencyContactName,
        emergencyContactPhone:
          body.emergencyContactPhone !== undefined
            ? sanitizeText(body.emergencyContactPhone, 40)
            : existing.emergencyContactPhone,
        guarantorName:
          body.guarantorName !== undefined
            ? sanitizeText(body.guarantorName, 120)
            : existing.guarantorName,
        guarantorPhone:
          body.guarantorPhone !== undefined
            ? sanitizeText(body.guarantorPhone, 40)
            : existing.guarantorPhone,
        guarantorNida:
          body.guarantorNida !== undefined
            ? sanitizeText(body.guarantorNida, 40)
            : existing.guarantorNida,
        guarantorRelation:
          body.guarantorRelation !== undefined
            ? sanitizeText(body.guarantorRelation, 80)
            : existing.guarantorRelation,
        contractType:
          body.contractType !== undefined
            ? sanitizeContractType(body.contractType)
            : existing.contractType,
        startDate:
          body.startDate !== undefined
            ? sanitizeText(body.startDate, 20) || existing.startDate
            : existing.startDate,
        endDate:
          body.endDate !== undefined
            ? sanitizeText(body.endDate, 20) || null
            : existing.endDate,
        probationMonths:
          body.probationMonths !== undefined
            ? Math.max(0, Math.min(12, Math.round(Number(body.probationMonths) || 0)))
            : existing.probationMonths,
        noticeDays:
          body.noticeDays !== undefined
            ? Math.max(1, Math.min(90, Math.round(Number(body.noticeDays) || 28)))
            : existing.noticeDays,
        monthlySalaryTzs: Math.round(salaryNum),
        deductionConsent:
          typeof body.deductionConsent === 'boolean'
            ? body.deductionConsent
            : existing.deductionConsent,
        maxMonthlyDeductionPct: nextMaxPct,
        legalJurisdiction:
          body.legalJurisdiction !== undefined
            ? sanitizeText(body.legalJurisdiction, 120) || existing.legalJurisdiction
            : existing.legalJurisdiction,
        customTerms:
          body.customTerms !== undefined
            ? sanitizeText(body.customTerms, 2000)
            : existing.customTerms,
        clausesSnapshot:
          customClauses.length > 0 ? customClauses : existing.clausesSnapshot,
        ownerSignatureDataUrl: ownerSig,
        ownerSignedAt:
          ownerSig && ownerSig !== existing.ownerSignatureDataUrl
            ? nowIso
            : ownerSig
              ? existing.ownerSignedAt
              : null,
        employeeSignatureDataUrl: empSig,
        employeeSignedAt:
          empSig && empSig !== existing.employeeSignatureDataUrl
            ? nowIso
            : empSig
              ? existing.employeeSignedAt
              : null,
        guarantorSignedNote:
          body.guarantorSignedNote !== undefined
            ? sanitizeText(body.guarantorSignedNote, 240)
            : existing.guarantorSignedNote,
        status: nextStatus,
        notes:
          body.notes !== undefined
            ? sanitizeText(body.notes, 800)
            : existing.notes,
        updatedAt: nowIso,
      };

      const saved = upsertEmploymentContract(updated);
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: req.authDeviceId || user.deviceId,
        action: 'EMPLOYMENT_CONTRACT_SAVED',
        summary: `Updated employment contract ${saved.contractNumber} (${saved.employeeName} -> ${saved.status})`,
        severity: saved.status === 'LEGAL_ACTION' ? 'WARNING' : 'INFO',
      });
      res.json({ ok: true, contract: saved });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Imeshindwa kusasisha mkataba wa ajira.',
      });
    }
  });

  // 5. Delete Contract (Owner only)
  app.delete('/api/owner/contracts/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    const id = asStr(req.params.id).trim();
    const existing = getEmploymentContractById(id);
    if (!existing) {
      res.status(404).json({ error: 'Mkataba haujapatikana.' });
      return;
    }
    const deleted = deleteEmploymentContract(id);
    if (deleted) {
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: req.authDeviceId || user.deviceId,
        action: 'EMPLOYMENT_CONTRACT_SAVED',
        summary: `Deleted employment contract ${existing.contractNumber} (${existing.employeeName})`,
        severity: 'WARNING',
      });
    }
    res.json({ ok: true, deletedId: id });
  });

  // 6. Log a Loss / Salary Deduction / Legal Escalation Incident against a Contract
  app.post(
    '/api/owner/contracts/:id/incidents',
    requireAuth,
    (req: AuthedRequest, res) => {
      const user = requireOwner(req, res);
      if (!user) return;

      const contractId = asStr(req.params.id).trim();
      const contract = getEmploymentContractById(contractId);
      if (!contract) {
        res.status(404).json({ error: 'Mkataba wa mfanyakazi haujapatikana.' });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const title = sanitizeText(body.title, 160);
      const description = sanitizeText(body.description, 1500);
      const lossAmountTzs = Math.round(Number(body.lossAmountTzs || 0));
      if (title.length < 3) {
        res.status(400).json({ error: 'Kichwa cha tukio la hasara kinahitajika.' });
        return;
      }
      if (!Number.isFinite(lossAmountTzs) || lossAmountTzs <= 0) {
        res.status(400).json({ error: 'Kiasi cha hasara (TZS) lazima kiwe zaidi ya 0.' });
        return;
      }

      const catRaw = asStr(body.category).trim().toUpperCase();
      const category: ContractLossIncident['category'] =
        catRaw === 'CASH_SHORTAGE' ||
        catRaw === 'FLOAT_LOSS' ||
        catRaw === 'STOCK_DEFICIT' ||
        catRaw === 'VOUCHER_FRAUD' ||
        catRaw === 'ASSET_DAMAGE'
          ? catRaw
          : 'OTHER';

      const recoveryMode = sanitizeRecoveryMode(body.recoveryMode);
      const statutoryDefaultMonthly =
        contract.monthlySalaryTzs > 0
          ? Math.round(
              (contract.monthlySalaryTzs * contract.maxMonthlyDeductionPct) / 100
            )
          : 0;
      const requestedMonthly = Number(body.monthlyDeductionTzs ?? statutoryDefaultMonthly);
      const monthlyDeductionTzs =
        Number.isFinite(requestedMonthly) && requestedMonthly >= 0
          ? Math.round(requestedMonthly)
          : statutoryDefaultMonthly;

      const status: ContractLossStatus =
        recoveryMode === 'POLICE_AND_COURT'
          ? 'LEGAL_ESCALATED'
          : recoveryMode === 'SALARY_DEDUCTION' || recoveryMode === 'HYBRID'
            ? 'DEDUCTING_SALARY'
            : 'OPEN';

      const nowIso = new Date().toISOString();
      const incident: ContractLossIncident = {
        id: `ecl-${crypto.randomUUID().slice(0, 12)}`,
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        employeeName: contract.employeeName,
        employeePhone: contract.employeePhone,
        ventureName: contract.ventureName,
        incidentDate: sanitizeText(body.incidentDate, 20) || nowIso.slice(0, 10),
        category,
        title,
        description,
        auditRef: sanitizeText(body.auditRef, 120),
        lossAmountTzs,
        recoveredAmountTzs: 0,
        remainingBalanceTzs: lossAmountTzs,
        monthlyDeductionTzs,
        recoveryMode,
        status,
        policeRbNumber: sanitizeText(body.policeRbNumber, 100),
        courtCaseRef: sanitizeText(body.courtCaseRef, 100),
        legalActionSummary: sanitizeText(body.legalActionSummary, 800),
        payments: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const saved = withDbTransaction(() => {
        const created = upsertContractLossIncident(incident);
        if (recoveryMode === 'POLICE_AND_COURT' && contract.status !== 'TERMINATED') {
          upsertEmploymentContract({
            ...contract,
            status: 'LEGAL_ACTION',
            updatedAt: nowIso,
          });
        }
        return created;
      });

      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: req.authDeviceId || user.deviceId,
        action: 'EMPLOYMENT_LOSS_RECORDED',
        summary: `Logged loss incident (${saved.title}: TZS ${saved.lossAmountTzs.toLocaleString()}) under ${saved.contractNumber} (${saved.employeeName}) [${saved.recoveryMode}]`,
        severity: recoveryMode === 'POLICE_AND_COURT' ? 'CRITICAL' : 'WARNING',
      });

      res.status(201).json({ ok: true, incident: saved });
    }
  );

  // 7. Record Salary Deduction or Repayment Installment against a Loss Incident
  app.post(
    '/api/owner/contracts/incidents/:incidentId/payments',
    requireAuth,
    (req: AuthedRequest, res) => {
      const user = requireOwner(req, res);
      if (!user) return;

      const incidentId = asStr(req.params.incidentId).trim();
      const existing = getContractLossIncidentById(incidentId);
      if (!existing) {
        res.status(404).json({ error: 'Tukio la hasara halikupatikana.' });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const rawAmount = Math.round(Number(body.amountTzs || 0));
      if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
        res.status(400).json({ error: 'Kiasi cha makato/malipo lazima kiwe zaidi ya 0.' });
        return;
      }
      if (existing.remainingBalanceTzs <= 0) {
        res.status(400).json({ error: 'Hasara hii tayari imekwishalipwa yote.' });
        return;
      }

      const appliedAmount = Math.min(rawAmount, existing.remainingBalanceTzs);
      const methodRaw = asStr(body.method).trim().toUpperCase();
      const method: ContractDeductionEntry['method'] =
        methodRaw === 'CASH_REPAYMENT' || methodRaw === 'MOBILE_MONEY'
          ? methodRaw
          : 'SALARY_DEDUCTION';

      const nowIso = new Date().toISOString();
      const entry: ContractDeductionEntry = {
        id: `ecp-${crypto.randomUUID().slice(0, 10)}`,
        amountTzs: appliedAmount,
        method,
        periodLabel: sanitizeText(body.periodLabel, 60) || nowIso.slice(0, 7),
        note: sanitizeText(body.note, 300),
        recordedAt: nowIso,
        recordedBy: user.name,
      };

      const payments = [entry, ...existing.payments];
      const recoveredAmountTzs = Math.min(
        existing.lossAmountTzs,
        existing.recoveredAmountTzs + appliedAmount
      );
      const remainingBalanceTzs = Math.max(
        0,
        existing.lossAmountTzs - recoveredAmountTzs
      );
      const nextStatus: ContractLossStatus =
        remainingBalanceTzs === 0 ? 'SETTLED' : existing.status;

      const updated = upsertContractLossIncident({
        ...existing,
        recoveredAmountTzs,
        remainingBalanceTzs,
        status: nextStatus,
        payments,
        updatedAt: nowIso,
      });

      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: req.authDeviceId || user.deviceId,
        action: 'EMPLOYMENT_LOSS_RECORDED',
        summary: `Recovered TZS ${appliedAmount.toLocaleString()} (${method}) for ${updated.contractNumber} · Remaining: TZS ${updated.remainingBalanceTzs.toLocaleString()}`,
        severity: 'INFO',
      });

      res.json({ ok: true, incident: updated });
    }
  );

  // 8. Update Police RB / Court Ref / Legal Status of a Loss Incident
  app.patch(
    '/api/owner/contracts/incidents/:incidentId',
    requireAuth,
    (req: AuthedRequest, res) => {
      const user = requireOwner(req, res);
      if (!user) return;

      const incidentId = asStr(req.params.incidentId).trim();
      const existing = getContractLossIncidentById(incidentId);
      if (!existing) {
        res.status(404).json({ error: 'Tukio la hasara halikupatikana.' });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const nextStatus = sanitizeLossStatus(body.status) || existing.status;
      const nextMode =
        body.recoveryMode !== undefined
          ? sanitizeRecoveryMode(body.recoveryMode)
          : existing.recoveryMode;
      const nowIso = new Date().toISOString();

      const updated = withDbTransaction(() => {
        const saved = upsertContractLossIncident({
          ...existing,
          status: nextStatus,
          recoveryMode: nextMode,
          policeRbNumber:
            body.policeRbNumber !== undefined
              ? sanitizeText(body.policeRbNumber, 100)
              : existing.policeRbNumber,
          courtCaseRef:
            body.courtCaseRef !== undefined
              ? sanitizeText(body.courtCaseRef, 100)
              : existing.courtCaseRef,
          legalActionSummary:
            body.legalActionSummary !== undefined
              ? sanitizeText(body.legalActionSummary, 800)
              : existing.legalActionSummary,
          monthlyDeductionTzs:
            body.monthlyDeductionTzs !== undefined &&
            Number.isFinite(Number(body.monthlyDeductionTzs))
              ? Math.max(0, Math.round(Number(body.monthlyDeductionTzs)))
              : existing.monthlyDeductionTzs,
          updatedAt: nowIso,
        });

        if (nextStatus === 'LEGAL_ESCALATED') {
          const c = getEmploymentContractById(existing.contractId);
          if (c && c.status !== 'TERMINATED') {
            upsertEmploymentContract({ ...c, status: 'LEGAL_ACTION', updatedAt: nowIso });
          }
        }
        return saved;
      });

      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: req.authDeviceId || user.deviceId,
        action: 'EMPLOYMENT_LOSS_RECORDED',
        summary: `Updated legal/recovery status for ${updated.contractNumber} (${updated.employeeName} -> ${updated.status})`,
        severity: updated.status === 'LEGAL_ESCALATED' ? 'CRITICAL' : 'INFO',
      });

      res.json({ ok: true, incident: updated });
    }
  );

  // 9. Delete Loss Incident
  app.delete(
    '/api/owner/contracts/incidents/:incidentId',
    requireAuth,
    (req: AuthedRequest, res) => {
      const user = requireOwner(req, res);
      if (!user) return;
      const incidentId = asStr(req.params.incidentId).trim();
      const deleted = deleteContractLossIncident(incidentId);
      if (!deleted) {
        res.status(404).json({ error: 'Tukio halikupatikana.' });
        return;
      }
      res.json({ ok: true, deletedId: incidentId });
    }
  );

  // 10. Compliance Permits, Business Licenses, Staff Certificates & Rent Leases Vault (Owner only)
  const sanitizePermitCategory = (raw: unknown): CompliancePermitCategory => {
    const s = asStr(raw).trim().toUpperCase();
    if (
      s === 'BUSINESS_LICENSE' ||
      s === 'TMDA_ADDO_DLDM' ||
      s === 'STAFF_CERTIFICATE' ||
      s === 'TRA_EFD' ||
      s === 'RENT_LEASE' ||
      s === 'BOT_AGENCY' ||
      s === 'BRELA_ANNUAL' ||
      s === 'OTHER'
    ) {
      return s;
    }
    return 'BUSINESS_LICENSE';
  };

  app.get('/api/owner/compliance-permits', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    res.json({ ok: true, permits: listCompliancePermits() });
  });

  app.post('/api/owner/compliance-permits', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const title = sanitizeText(body.title, 160);
    const expiryDate = sanitizeText(body.expiryDate, 20);
    if (title.length < 2) {
      res.status(400).json({ error: 'Jina la kibali, leseni au pango linahitajika.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      res.status(400).json({ error: 'Tarehe ya kuisha muda (YYYY-MM-DD) inahitajika.' });
      return;
    }
    const alertDaysNum = Number(body.alertDaysBefore ?? 30);
    const renewalCostNum = Number(body.renewalCostTzs ?? 0);
    const nowIso = new Date().toISOString();
    const record: CompliancePermitRecord = {
      id: `prm-${crypto.randomBytes(6).toString('hex')}`,
      businessOrBranchName: sanitizeText(body.businessOrBranchName, 140) || 'AVALON Kuu',
      category: sanitizePermitCategory(body.category),
      title,
      permitNumber: sanitizeText(body.permitNumber, 80),
      issuer: sanitizeText(body.issuer, 120),
      holderName: sanitizeText(body.holderName, 120),
      holderPhone: sanitizeText(body.holderPhone, 40),
      issueDate: sanitizeText(body.issueDate, 20),
      expiryDate,
      alertDaysBefore: Number.isFinite(alertDaysNum)
        ? Math.max(1, Math.min(365, Math.round(alertDaysNum)))
        : 30,
      renewalCostTzs: Number.isFinite(renewalCostNum)
        ? Math.max(0, Math.round(renewalCostNum))
        : 0,
      notes: sanitizeText(body.notes, 600),
      updatedBy: user.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const saved = upsertCompliancePermit(record);
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: req.authDeviceId || user.deviceId,
      action: 'SETTINGS_UPDATED',
      summary: `Added compliance permit/lease: ${saved.title} (${saved.businessOrBranchName}) exp ${saved.expiryDate}`,
      severity: 'INFO',
    });
    res.status(201).json({ ok: true, permit: saved });
  });

  app.patch('/api/owner/compliance-permits/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    const id = asStr(req.params.id).trim();
    const existing = getCompliancePermitById(id);
    if (!existing) {
      res.status(404).json({ error: 'Kibali au rekodi haikupatikana.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const expiryDate =
      body.expiryDate !== undefined
        ? sanitizeText(body.expiryDate, 20)
        : existing.expiryDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      res.status(400).json({ error: 'Tarehe ya kuisha muda (YYYY-MM-DD) si sahihi.' });
      return;
    }
    const alertDaysNum =
      body.alertDaysBefore !== undefined
        ? Number(body.alertDaysBefore)
        : existing.alertDaysBefore;
    const renewalCostNum =
      body.renewalCostTzs !== undefined
        ? Number(body.renewalCostTzs)
        : existing.renewalCostTzs;
    const updated = upsertCompliancePermit({
      ...existing,
      businessOrBranchName:
        body.businessOrBranchName !== undefined
          ? sanitizeText(body.businessOrBranchName, 140) || existing.businessOrBranchName
          : existing.businessOrBranchName,
      category:
        body.category !== undefined
          ? sanitizePermitCategory(body.category)
          : existing.category,
      title:
        body.title !== undefined
          ? sanitizeText(body.title, 160) || existing.title
          : existing.title,
      permitNumber:
        body.permitNumber !== undefined
          ? sanitizeText(body.permitNumber, 80)
          : existing.permitNumber,
      issuer:
        body.issuer !== undefined ? sanitizeText(body.issuer, 120) : existing.issuer,
      holderName:
        body.holderName !== undefined
          ? sanitizeText(body.holderName, 120)
          : existing.holderName,
      holderPhone:
        body.holderPhone !== undefined
          ? sanitizeText(body.holderPhone, 40)
          : existing.holderPhone,
      issueDate:
        body.issueDate !== undefined
          ? sanitizeText(body.issueDate, 20)
          : existing.issueDate,
      expiryDate,
      alertDaysBefore: Number.isFinite(alertDaysNum)
        ? Math.max(1, Math.min(365, Math.round(alertDaysNum)))
        : existing.alertDaysBefore,
      renewalCostTzs: Number.isFinite(renewalCostNum)
        ? Math.max(0, Math.round(renewalCostNum))
        : existing.renewalCostTzs,
      notes: body.notes !== undefined ? sanitizeText(body.notes, 600) : existing.notes,
      updatedBy: user.name,
      updatedAt: new Date().toISOString(),
    });
    res.json({ ok: true, permit: updated });
  });

  app.delete('/api/owner/compliance-permits/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    const id = asStr(req.params.id).trim();
    const deleted = deleteCompliancePermit(id);
    if (!deleted) {
      res.status(404).json({ error: 'Kibali au rekodi haikupatikana.' });
      return;
    }
    res.json({ ok: true, deletedId: id });
  });
}
