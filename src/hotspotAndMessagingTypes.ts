export type HotspotRouterType =
  | 'MIKROTIK'
  | 'HUAWEI_CPE'
  | 'ZTE_CPE'
  | 'TPLINK_OMADA'
  | 'HALOTEL_ROUTER'
  | 'OPENWRT'
  | 'GENERIC_PORTAL'
  | 'MANUAL_GATEWAY';

export interface HotspotRouter {
  id: string;
  name: string;
  routerType: HotspotRouterType;
  ssid: string;
  branchId: string | null;
  ipOrHost: string;
  controlUrl: string;
  portalRedirectUrl?: string;
  hasBridgeToken: boolean;
  active: boolean;
  notes: string;
  lastSyncedAt?: string | null;
  lastSyncIp?: string | null;
  lastSyncSource?: string | null;
  lastActiveCount?: number;
  routerUptime?: string | null;
  routerModel?: string | null;
  syncIntervalSec?: number;
  strictMacBinding?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type VoucherApplicationStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED';

export interface HotspotVoucherApplication {
  id: string;
  applicationCode: string;
  customerName: string;
  customerPhone: string;
  deviceType: string;
  deviceMac: string;
  planId: string;
  planName: string;
  planPriceTzs: number;
  planDurationMinutes: number;
  paymentPreference: 'CASH_COUNTER' | 'MOBILE_MONEY' | 'HALOPESA';
  status: VoucherApplicationStatus;
  routerId: string | null;
  routerName?: string;
  branchId: string | null;
  voucherCodeIssued?: string;
  issuedSessionId?: string;
  processedByUserId?: string;
  processedByName?: string;
  createdAt: string;
  processedAt?: string | null;
}

export interface HotspotPlan {
  id: string;
  name: string;
  durationMinutes: number;
  priceTzs: number;
  speedLimitMbps: number;
  dataCapMb: number;
  active: boolean;
  createdAt: string;
}

export type HotspotSessionStatus =
  | 'ACTIVE'
  | 'EXPIRED'
  | 'REVOKED';

export interface HotspotSession {
  id: string;
  voucherCode: string;
  customerName: string;
  customerPhone: string;
  customerMac: string;
  customerIp: string;
  routerId: string | null;
  routerName?: string;
  planId: string;
  planName: string;
  durationMinutes: number;
  amountTzs: number;
  speedLimitMbps?: number;
  dataCapMb?: number;
  dataUsedMb?: number;
  batchId?: string | null;
  lastHeartbeatAt?: string | null;
  macResetCount?: number;
  paymentMethod: 'CASH' | 'MOBILE_MONEY' | 'HALOPESA' | 'FREE';
  status: HotspotSessionStatus;
  startedAt: string;
  expiresAt: string;
  expiredAt: string | null;
  revokedReason: string | null;
  createdByUserId: string;
  createdByName: string;
  branchId: string | null;
  routerDisconnectSynced: boolean;
}

export type HotspotFraudAlertType =
  | 'FREE_VOUCHER_BLOCKED'
  | 'STAFF_BURST'
  | 'EXCESS_REVOKES'
  | 'MAC_SHARING_ABUSE'
  | 'VOUCHER_BRUTE_FORCE'
  | 'APPLICATION_SPAM'
  | 'EMERGENCY_LOCKDOWN';

export interface HotspotSecurityAlert {
  id: string;
  alertType: HotspotFraudAlertType;
  severity: 'WARNING' | 'CRITICAL';
  blocked: boolean;
  summary: string;
  actorUserId: string | null;
  actorName: string | null;
  branchId: string | null;
  targetMac: string | null;
  targetPhone: string | null;
  clientIp: string | null;
  voucherCode: string | null;
  resolved: boolean;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface HotspotSecuritySettings {
  antiFraudEnabled: boolean;
  blockFreeWithoutOwner: boolean;
  autoLockSuspiciousVoucherIssue: boolean;
  alertOwnerWhatsAppSms: boolean;
  emergencyLockdown: boolean;
  maxVouchersPerStaff15Min: number;
  maxRevokesPerStaffHour: number;
  maxFailedVoucherAttempts15Min: number;
  maxPendingAppsPerCustomerHour: number;
  updatedAt: string;
}

export type SecurityIncidentType =
  | 'BRUTE_FORCE_LOCKOUT'
  | 'NEW_DEVICE_OR_IP_LOGIN'
  | 'PRIVILEGE_ESCALATION_ATTEMPT'
  | 'UNAUTHORIZED_ENDPOINT_PROBE'
  | 'INJECTION_OR_SCANNER_PROBE'
  | 'RATE_LIMIT_FLOOD'
  | 'STAFF_ACCOUNT_AUTO_LOCKED'
  | 'SENSITIVE_DATA_TAMPER_OR_DELETE'
  | 'SETTINGS_TAMPER_ATTEMPT'
  | 'UNREGISTERED_BRIDGE_ATTEMPT';

export interface SecurityIncidentRecord {
  id: string;
  incidentType: SecurityIncidentType;
  severity: 'WARNING' | 'CRITICAL';
  blocked: boolean;
  autoLocked: boolean;
  actorUserId: string | null;
  actorName: string | null;
  actorRole: string | null;
  actorEmail: string | null;
  branchId: string | null;
  deviceId: string | null;
  ipAddress: string | null;
  route: string;
  method: string;
  summary: string;
  detailsJson: string;
  smsSent: boolean;
  whatsappSent: boolean;
  resolved: boolean;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export type MessageChannel = 'EMAIL' | 'SMS' | 'WHATSAPP';

export type MessageOutboxStatus = 'QUEUED' | 'SENT' | 'FAILED';

export interface MessageOutboxItem {
  id: string;
  channel: MessageChannel;
  recipient: string;
  subject: string;
  body: string;
  senderPhone: string;
  senderEmail: string;
  relatedEntityType: string;
  relatedEntityId: string;
  messageKind: 'RECEIPT' | 'THANK_YOU' | 'HOTSPOT_VOUCHER' | 'REPORT' | 'SECURITY_ALERT' | 'GENERAL';
  status: MessageOutboxStatus;
  attempts: number;
  lastError: string | null;
  nextRetryAt: string | null;
  createdAt: string;
  sentAt: string | null;
  branchId: string | null;
  createdByUserId: string | null;
  createdByName: string | null;
}

export interface MessagingSettings {
  systemEmail: string;
  businessPhone: string;
  businessWhatsapp: string;
  autoThankYouEnabled: boolean;
  thankYouTemplate: string;
  autoSendPosReceiptEnabled: boolean;
  autoReceiptChannel: 'WHATSAPP' | 'SMS' | 'BOTH';
  autoEodReportEnabled: boolean;
  autoEodReportHourEat: number;
  ownerAlertPhone: string;
  autoDebtReminderEnabled: boolean;
  lastEodSentDateEat?: string | null;
  lastDebtReminderDateEat?: string | null;
  smsGatewayMode: 'ANDROID_SIM_BRIDGE' | 'WEBHOOK' | 'MANUAL';
  hasDeviceBridgeToken: boolean;
  smtpConfigured: boolean;
  smsWebhookConfigured: boolean;
  whatsappWebhookConfigured: boolean;
  whatsappBridgeConnected?: boolean;
  updatedAt: string;
}

export type WhatsAppBridgeState =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'QR_READY'
  | 'CONNECTED'
  | 'LOGGED_OUT'
  | 'ERROR';

export interface WhatsAppBridgeStatus {
  state: WhatsAppBridgeState;
  connectedPhone: string | null;
  connectedName: string | null;
  qrDataUrl: string | null;
  hasSavedSession: boolean;
  sentCountHour: number;
  maxPerHour: number;
  lastError: string | null;
  lastConnectedAt: string | null;
  lastSentAt: string | null;
}
