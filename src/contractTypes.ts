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

export interface OwnerContractsStateResponse {
  template: EmploymentContractTemplate;
  contracts: EmploymentContract[];
  incidents: ContractLossIncident[];
}
