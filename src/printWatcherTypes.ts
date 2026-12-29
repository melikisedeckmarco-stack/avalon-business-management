export type PrintWatcherJobStatus = 'UNBILLED' | 'BILLED' | 'WAIVED';

export interface PrintWatcherDevice {
  id: string;
  businessId: string;
  branchId: string;
  name: string;
  printerFilter: string;
  tokenPrefix: string;
  pricePerBwPageTzs: number;
  pricePerColorPageTzs: number;
  active: boolean;
  lastSeenAt: string | null;
  lastIp: string | null;
  lastHostname: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrintWatcherJob {
  id: string;
  deviceId: string;
  deviceName: string;
  businessId: string;
  branchId: string;
  externalJobId: string;
  dedupKey: string;
  documentName: string;
  printerName: string;
  pcUser: string;
  pagesPrinted: number;
  copies: number;
  totalPages: number;
  isColor: boolean;
  unitPriceTzs: number;
  expectedRevenueTzs: number;
  status: PrintWatcherJobStatus;
  posSaleId: string | null;
  notes: string;
  printedAt: string;
  createdAt: string;
}

export interface PrintWatcherDailyReconciliation {
  dateLabel: string;
  totalJobsToday: number;
  totalPagesToday: number;
  bwPagesToday: number;
  colorPagesToday: number;
  expectedPrintRevenueTodayTzs: number;
  unbilledPagesToday: number;
  unbilledExpectedRevenueTodayTzs: number;
  billedPagesToday: number;
  waivedPagesToday: number;
  posPrintSalesTodayTzs: number;
  posPrintUnitsToday: number;
  unrecordedGapTzs: number;
}

export interface PrintWatcherStateResponse {
  devices: PrintWatcherDevice[];
  jobs: PrintWatcherJob[];
  reconciliation: PrintWatcherDailyReconciliation;
}

export interface PrintWatcherBusinessSummary {
  businessId: string;
  businessName: string;
  industry: string;
  activeDevices: number;
  onlineDevices: number;
  offlineDevices: number;
  lastSeenAt: string | null;
  totalPagesToday: number;
  expectedPrintRevenueTodayTzs: number;
  posPrintSalesTodayTzs: number;
  unrecordedGapTzs: number;
  unbilledJobsToday: number;
}

export interface PrintWatcherOverviewResponse {
  summaries: PrintWatcherBusinessSummary[];
  totals: {
    totalActiveDevices: number;
    totalOnlineDevices: number;
    totalOfflineDevices: number;
    totalPagesToday: number;
    totalUnrecordedGapTzs: number;
  };
}
