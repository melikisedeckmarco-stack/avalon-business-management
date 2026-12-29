import crypto from 'node:crypto';
import type express from 'express';
import {
  appendMoneyAuditDirect,
  buildDefaultEmploymentContractTemplate,
  deleteContractLossIncident,
  deleteEmploymentContract,
  getContractLossIncidentById,
  getEmploymentContractById,
  getEmploymentContractTemplate,
  listContractLossIncidents,
  listEmploymentContracts,
  updateEmploymentContractTemplate,
  upsertContractLossIncident,
  upsertEmploymentContract,
  withDbTransaction,
} from '../db/sqliteStore.ts';
import type {
  ContractClauseItem,
  ContractDeductionEntry,
  ContractLossIncident,
  ContractLossStatus,
  ContractRecoveryMode,
  EmploymentContract,
  EmploymentContractStatus,
  EmploymentContractTemplate,
  EmploymentContractType,
} from '../contractTypes.ts';
import type { UserAccount } from '../types.ts';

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

export function registerEmploymentContractsRoutes(
  app: express.Express,
  requireAuth: RequireAuthMiddleware
): void {
  // 1. Get full Owner contracts state (Master Template, All Contracts, All Loss/Legal Incidents)
  app.get('/api/owner/contracts/state', requireAuth, (req: AuthedRequest, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    res.json({
      template: getEmploymentContractTemplate(),
      contracts: listEmploymentContracts(),
      incidents: listContractLossIncidents(),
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
}
