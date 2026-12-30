export type EmploymentContractStatus =
  | 'DRAFT'
  | 'PENDING_SIGNATURE'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'LEGAL_ACTION'
  | 'TERMINATED';

export type EmploymentContractType =
  | 'PERMANENT'
  | 'FIXED_TERM'
  | 'PROBATION'
  | 'TASK_BASED';

export interface ContractClauseItem {
  id: string;
  number: string;
  titleSw: string;
  titleEn: string;
  bodySw: string;
  bodyEn: string;
}

export interface EmploymentContractTemplate {
  companyLegalName: string;
  companyRegistrationNote: string;
  employerRepresentativeTitle: string;
  jurisdictionCity: string;
  governingLawTextSw: string;
  governingLawTextEn: string;
  defaultProbationMonths: number;
  defaultNoticeDays: number;
  defaultMaxMonthlyDeductionPct: number;
  defaultEmployerSignatureDataUrl: string | null;
  clauses: ContractClauseItem[];
  updatedAt: string;
}

export interface EmploymentContract {
  id: string;
  contractNumber: string;
  employeeUserId: string | null;
  ventureCategory: string;
  ventureName: string;
  branchName: string;
  jobTitle: string;
  employeeName: string;
  employeePhone: string;
  employeeEmail: string;
  nidaNumber: string;
  physicalAddress: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  guarantorName: string;
  guarantorPhone: string;
  guarantorNida: string;
  guarantorRelation: string;
  contractType: EmploymentContractType;
  startDate: string;
  endDate: string | null;
  probationMonths: number;
  noticeDays: number;
  monthlySalaryTzs: number;
  deductionConsent: boolean;
  maxMonthlyDeductionPct: number;
  legalJurisdiction: string;
  customTerms: string;
  clausesSnapshot: ContractClauseItem[];
  ownerSignatureDataUrl: string | null;
  ownerSignedAt: string | null;
  employeeSignatureDataUrl: string | null;
  employeeSignedAt: string | null;
  guarantorSignedNote: string;
  status: EmploymentContractStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type ContractLossStatus =
  | 'OPEN'
  | 'DEDUCTING_SALARY'
  | 'LEGAL_ESCALATED'
  | 'SETTLED';

export type ContractRecoveryMode =
  | 'SALARY_DEDUCTION'
  | 'DIRECT_REPAYMENT'
  | 'POLICE_AND_COURT'
  | 'HYBRID';

export interface ContractDeductionEntry {
  id: string;
  amountTzs: number;
  method: 'SALARY_DEDUCTION' | 'CASH_REPAYMENT' | 'MOBILE_MONEY';
  periodLabel: string;
  note: string;
  recordedAt: string;
  recordedBy: string;
}

export interface ContractLossIncident {
  id: string;
  contractId: string;
  contractNumber: string;
  employeeName: string;
  employeePhone: string;
  ventureName: string;
  incidentDate: string;
  category:
    | 'CASH_SHORTAGE'
    | 'FLOAT_LOSS'
    | 'STOCK_DEFICIT'
    | 'VOUCHER_FRAUD'
    | 'ASSET_DAMAGE'
    | 'OTHER';
  title: string;
  description: string;
  auditRef: string;
  lossAmountTzs: number;
  recoveredAmountTzs: number;
  remainingBalanceTzs: number;
  monthlyDeductionTzs: number;
  recoveryMode: ContractRecoveryMode;
  status: ContractLossStatus;
  policeRbNumber: string;
  courtCaseRef: string;
  legalActionSummary: string;
  payments: ContractDeductionEntry[];
  createdAt: string;
  updatedAt: string;
}

export type ApplicantIdType =
  | 'NIDA'
  | 'VOTER_ID'
  | 'DRIVING_LICENSE'
  | 'PASSPORT'
  | 'ZANZIBAR_ID';

export type JobApplicationStatus =
  | 'PENDING'
  | 'SHORTLISTED'
  | 'INTERVIEW_CALLED'
  | 'HIRED'
  | 'REJECTED';

export interface JobScreeningAnswer {
  questionId: string;
  questionSw: string;
  questionEn: string;
  answer: string;
}

export interface JobApplicationRecord {
  id: string;
  referenceCode: string;
  fullName: string;
  phone: string;
  email: string;
  gender: 'MALE' | 'FEMALE' | 'UNSPECIFIED';
  dateOfBirth: string;
  regionDistrict: string;
  wardStreet: string;
  physicalAddress: string;
  positionApplied: string;
  preferredLocation: string;
  educationLevel: string;
  skillsSummary: string;
  experienceSummary: string;
  motivationNote: string;
  poBoxAddressed?: string;
  applicationLetterSubject?: string;
  applicationLetterBody?: string;
  screeningSector?: string;
  screeningAnswers?: JobScreeningAnswer[];
  idType: ApplicantIdType;
  idNumber: string;
  applicantPhotoDataUrl: string;
  idPhotoDataUrl: string;
  certificatePhotoDataUrl?: string;
  guarantorName: string;
  guarantorPhone: string;
  guarantorRelationship: string;
  guarantorOccupation: string;
  guarantorAddress: string;
  guarantorIdType: ApplicantIdType | '';
  guarantorIdNumber: string;
  declarationAccepted: boolean;
  status: JobApplicationStatus;
  interviewDate: string;
  interviewTime: string;
  interviewVenue: string;
  ownerNotes: string;
  rejectionReason: string;
  linkedContractId: string | null;
  linkedStaffUserId?: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  submittedIp?: string;
  createdAt: string;
  updatedAt: string;
}

export type CompliancePermitCategory =
  | 'BUSINESS_LICENSE'
  | 'TMDA_ADDO_DLDM'
  | 'STAFF_CERTIFICATE'
  | 'TRA_EFD'
  | 'RENT_LEASE'
  | 'BOT_AGENCY'
  | 'BRELA_ANNUAL'
  | 'OTHER';

export interface CompliancePermitRecord {
  id: string;
  businessOrBranchName: string;
  category: CompliancePermitCategory;
  title: string;
  permitNumber: string;
  issuer: string;
  holderName: string;
  holderPhone: string;
  issueDate: string;
  expiryDate: string;
  alertDaysBefore: number;
  renewalCostTzs: number;
  notes: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface OwnerContractsStateResponse {
  template: EmploymentContractTemplate;
  contracts: EmploymentContract[];
  incidents: ContractLossIncident[];
  applications?: JobApplicationRecord[];
  permits?: CompliancePermitRecord[];
}

