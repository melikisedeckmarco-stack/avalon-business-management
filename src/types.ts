export type UserRole =
  | 'OWNER'
  | 'BUSINESS_MANAGER'
  | 'MANAGER'
  | 'CASHIER'
  | 'AUDITOR';

export type AppModule =
  | 'MONEY_SERVICES'
  | 'BUSINESS_MANAGEMENT'
  | 'OWNER_CONSOLIDATED'
  | 'HOTSPOT_WIFI'
  | 'MESSAGING_CENTER'
  | 'GPS_CENTER'
  | 'SPIN_COMMUNITY'
  | 'CUSTOMER_ORDERS'
  | 'EMPLOYMENT_CONTRACTS'
  | 'AVALON_PAY_BLUEPRINT';

export type ProviderId =
  | 'M_PESA'
  | 'AIRTEL_MONEY'
  | 'YAS_TIGO_PESA'
  | 'HALOPESA'
  | 'CRDB'
  | 'NMB';

export type TransactionType =
  | 'CASH_IN'
  | 'CASH_OUT'
  | 'LIPA_CASHOUT'
  | 'MONEY_TRANSFER'
  | 'BANK_DEPOSIT'
  | 'BANK_WITHDRAWAL'
  | 'FLOAT_TRANSFER'
  | 'REVERSAL';

export type TransactionStatus = 'CONFIRMED' | 'PENDING' | 'FAILED' | 'REVERSED';

export type SyncStatus = 'SYNCED' | 'PENDING_SYNC' | 'SYNC_FAILED';

export type AppRoute =
  | 'DASHBOARD'
  | 'RECORD'
  | 'LEDGER'
  | 'FLOATS'
  | 'REPORTS'
  | 'AUDIT'
  | 'BRANCHES';

export interface BusinessPermissionSet {
  canProcessPosSales: boolean;
  canApplyDiscounts: boolean;
  canProcessRefunds: boolean;
  canManageProducts: boolean;
  canAdjustStock: boolean;
  canApproveTransfers: boolean;
  canManagePurchases: boolean;
  canManageCustomers: boolean;
  canManageShifts: boolean;
  canViewCostAndProfit: boolean;
  canManageEmployees: boolean;
  canExportReports: boolean;
}

export interface ProviderMeta {
  id: ProviderId;
  name: string;
  shortName: string;
  category: 'MOBILE_MONEY' | 'BANK_AGENCY';
  operatorLabel: string;
  accentBg: string;
  accentText: string;
  accentBorder: string;
}

export interface Branch {
  id: string;
  code: string;
  name: string;
  region: string;
  address: string;
  managerName: string;
  openingCashTzs: number;
  openingFloats: Record<ProviderId, number>;
  dailyTargetTzs: number;
  activeStaffCount: number;
}

export type OfficialIdType =
  | 'NIDA'
  | 'VOTER_ID'
  | 'DRIVING_LICENSE'
  | 'PASSPORT'
  | 'ZANZIBAR_ID';

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  username?: string;
  phone?: string;
  avatarUrl?: string;
  dob?: string;
  idType?: OfficialIdType;
  idNumber?: string;
  idPhotoUrl?: string;
  certificatePhotoUrl?: string;
  address?: string;
  region?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  guarantorRelation?: string;
  guarantorAddress?: string;
  guarantorIdNumber?: string;
  role: UserRole;
  branchId: string | null;
  branchName: string;
  deviceId: string;
  title: string;
  demoAccessCode?: string;
  moduleAccess?: 'MONEY_SERVICES' | 'BUSINESS' | 'BOTH' | 'HOTSPOT_WIFI';
  businessId?: string | null;
  businessName?: string;
  assignedBranchIds?: string[];
  assignedTerminalIds?: string[];
  assignedCategoryIds?: string[];
  permissions?: BusinessPermissionSet;
  active?: boolean;
}

export interface Transaction {
  id: string;
  idempotencyKey: string;
  reference: string;
  branchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  deviceId: string;
  type: TransactionType;
  provider: ProviderId;
  destinationProvider?: ProviderId;
  reversedOriginalType?: TransactionType;
  reversesTxId?: string;
  reversesReference?: string;
  reversalReason?: string;
  reversedBy?: string;
  reversedAt?: string;
  amountTzs: number;
  payoutCashTzs?: number;
  estimatedCommissionTzs: number;
  confirmedProfitTzs: number | null;
  status: TransactionStatus;
  customerIdentifier: string;
  notes: string;
  createdAt: string;
  confirmedAt?: string;
  confirmedBy?: string;
  editedAt?: string;
  editedBy?: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
  syncError?: string;
}

export interface FloatAdjustment {
  id: string;
  branchId: string;
  target: ProviderId | 'CASH_VAULT';
  direction: 'TOP_UP' | 'REDUCE';
  amountTzs: number;
  reference: string;
  recordedBy: string;
  deviceId: string;
  createdAt: string;
  notes: string;
}

export interface ReconciliationChannelLine {
  expectedTzs: number;
  actualTzs: number;
  differenceTzs: number;
}

export interface ReconciliationRecord {
  id: string;
  branchId: string;
  createdAt: string;
  recordedBy: string;
  userRole: UserRole;
  deviceId: string;
  openingCashTzs: number;
  expectedClosingCashTzs: number;
  actualCashTzs: number;
  cashDifferenceTzs: number;
  expectedMobileFloatTzs: number;
  actualMobileFloatTzs: number;
  mobileFloatDifferenceTzs: number;
  expectedBankBalanceTzs: number;
  actualBankBalanceTzs: number;
  bankDifferenceTzs: number;
  totalDifferenceTzs: number;
  status: 'BALANCED' | 'SHORTAGE' | 'EXCESS';
  explanation: string;
  channelBreakdown: Record<ProviderId, ReconciliationChannelLine>;
}

export type AuditAction =
  | 'LOGIN'
  | 'LOGOUT'
  | 'TRANSACTION_RECORDED'
  | 'TRANSACTION_CONFIRMED'
  | 'TRANSACTION_EDITED'
  | 'TRANSACTION_REVERSED'
  | 'TRANSACTION_FAILED'
  | 'DUPLICATE_PREVENTED'
  | 'FLOAT_ADJUSTMENT'
  | 'COMMISSION_RECONCILED'
  | 'RECONCILIATION_RECORDED'
  | 'OFFLINE_SYNC'
  | 'SYNC_FAILED'
  | 'PERMISSION_DENIED'
  | 'REPORT_EXPORTED'
  | 'BRANCH_CREATED'
  | 'BRANCH_UPDATED'
  | 'BRANCH_DELETED'
  | 'STAFF_UPDATED'
  | 'SETTINGS_UPDATED'
  | 'HOTSPOT_VOUCHER_ISSUED'
  | 'HOTSPOT_VOUCHER_REVOKED'
  | 'DELETE_COMMUNITY_POST'
  | 'SPIN_ADD_TO_GROUP'
  | 'SPIN_DIRECT_ADD'
  | 'SPIN_PLAY_STARTED'
  | 'SPIN_PAYOUT_COMPLETED'
  | 'SPIN_SETTINGS_UPDATED'
  | 'ANIMAL_BET_CONFIRMED'
  | 'ANIMAL_SPIN_STARTED'
  | 'ANIMAL_PAYOUT_COMPLETED'
  | 'LIPA_NAMBA_AUTO_MATCHED'
  | 'ORDER_PAYMENT_AUTO_MATCHED'
  | 'FACEBOOK_POST_TRIGGERED'
  | 'PROMO_SPIN_TOKEN_ISSUED'
  | 'PROMO_SPIN_TOKEN_REDEEMED'
  | 'WAKALA_SMS_RECEIVED'
  | 'WAKALA_SMS_POSTED'
  | 'WAKALA_SIM_ROUTE_UPDATED'
  | 'EMPLOYMENT_CONTRACT_SAVED'
  | 'EMPLOYMENT_LOSS_RECORDED';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  branchId: string;
  deviceId: string;
  action: AuditAction;
  summary: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
}

export interface AvalonAppState {
  branches: Branch[];
  transactions: Transaction[];
  floatAdjustments: FloatAdjustment[];
  reconciliations: ReconciliationRecord[];
  auditLogs: AuditLogEntry[];
  lastSimulatedSyncAt: string | null;
  dataSourceMode: 'DEMO_BACKEND';
}

export interface ProviderBalanceBreakdown {
  providerId: ProviderId;
  openingTzs: number;
  confirmedTxDeltaTzs: number;
  adjustmentDeltaTzs: number;
  currentBalanceTzs: number;
  confirmedTxCount: number;
  pendingAmountTzs: number;
}

export interface BranchCalculatedBalances {
  branchId: string;
  openingCashTzs: number;
  confirmedCashDeltaTzs: number;
  cashAdjustmentDeltaTzs: number;
  currentCashTzs: number;
  providers: Record<ProviderId, ProviderBalanceBreakdown>;
  totalMobileFloatTzs: number;
  totalBankBalanceTzs: number;
  totalChannelFloatTzs: number;
  pendingTransactionsCount: number;
  failedTransactionsCount: number;
  reversedTransactionsCount: number;
}

export interface BalanceAuditRecord {
  id: string;
  timestamp: string;
  branchId: string;
  channel: ProviderId | 'CASH_VAULT';
  sourceType: 'CONFIRMED_TX' | 'FLOAT_ADJUSTMENT' | 'REVERSAL';
  reference: string;
  description: string;
  deltaTzs: number;
  balanceAfterTzs: number;
  actor: string;
  deviceId: string;
}

export interface WakalaSimRoute {
  id: string;
  simPhone: string;
  label: string;
  branchId: string;
  defaultProvider: ProviderId;
  autoPost: boolean;
  active: boolean;
  lastSeenAt: string | null;
  lastProvider: string | null;
  totalEvents: number;
  createdAt: string;
  updatedAt: string;
}

export type WakalaSmsStatus =
  | 'PENDING_REVIEW'
  | 'POSTED'
  | 'IGNORED'
  | 'DUPLICATE';

export interface WakalaSmsInboxItem {
  id: string;
  provider: ProviderId;
  txType: TransactionType;
  amountTzs: number;
  commissionTzs: number;
  reference: string;
  customerIdentifier: string;
  receivedLine: string;
  branchId: string;
  senderLabel: string;
  rawText: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  status: WakalaSmsStatus;
  postedTransactionId: string | null;
  errorNote: string | null;
  createdAt: string;
  updatedAt: string;
}
