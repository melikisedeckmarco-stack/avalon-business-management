export type LaunchCheckStatus = 'READY' | 'PARTIAL' | 'ACTION_REQUIRED';

export type LaunchCheckId =
  | 'DEMO_CLEANUP'
  | 'STAFF_AND_CONTRACTS'
  | 'CASH_POINTS_AND_FLOATS'
  | 'SHOPS_AND_CATALOG'
  | 'PRINT_WATCHER_PC'
  | 'MESSAGING_AND_EOD_GUARD'
  | 'SECURITY_AND_RECOVERY';

export type LaunchActionTarget =
  | 'PURGE_DEMO'
  | 'OPEN_STAFF'
  | 'OPEN_CONTRACTS'
  | 'OPEN_MONEY_BRANCHES'
  | 'OPEN_BUSINESS_PRODUCTS'
  | 'OPEN_PRINT_WATCHER'
  | 'OPEN_MESSAGING'
  | 'OPEN_SECURITY'
  | 'OPEN_BACKUPS';

export interface LaunchReadinessCheck {
  id: LaunchCheckId;
  titleSw: string;
  titleEn: string;
  status: LaunchCheckStatus;
  detailSw: string;
  detailEn: string;
  actionLabelSw: string;
  actionLabelEn: string;
  actionTarget: LaunchActionTarget;
}

export interface LaunchReadinessReport {
  generatedAt: string;
  readyCount: number;
  partialCount: number;
  actionRequiredCount: number;
  totalChecks: number;
  demoModeActive: boolean;
  checks: LaunchReadinessCheck[];
  metrics: {
    nonDemoOwnersCount: number;
    demoUsersCount: number;
    realStaffCount: number;
    activeSignedContractsCount: number;
    pendingContractsCount: number;
    realMoneyBranchesCount: number;
    fundedCashPointsCount: number;
    realBusinessesCount: number;
    realProductsCount: number;
    stockedProductsCount: number;
    trackedExpiryProductsCount: number;
    pwActiveDevicesCount: number;
    pwOnlineDevicesCount: number;
    whatsappState: string;
    whatsappConnected: boolean;
    whatsappHasSavedSession: boolean;
    smsDeviceBridgeConfigured: boolean;
    emailConfigured: boolean;
    autoEodReportEnabled: boolean;
    ownerAlertPhone: string;
    ownerMfaEnabled: boolean;
    ownerPasskeyCount: number;
    verifiedBackupCount: number;
    latestBackupAt: string | null;
    isProductionRuntime: boolean;
    isManagedCloudRun: boolean;
    sessionSecretConfigured: boolean;
    backupEncryptionConfigured: boolean;
    offsiteBackupConfigured: boolean;
    sealSecretConfigured: boolean;
  };
}
