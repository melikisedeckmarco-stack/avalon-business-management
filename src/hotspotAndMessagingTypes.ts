export type HotspotRouterType =
  | 'HALOTEL_ROUTER'
  | 'MIKROTIK'
  | 'OPENWRT'
  | 'MANUAL_GATEWAY';

export interface HotspotRouter {
  id: string;
  name: string;
  routerType: HotspotRouterType;
  ssid: string;
  branchId: string | null;
  ipOrHost: string;
  controlUrl: string;
  hasBridgeToken: boolean;
  active: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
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
  messageKind: 'RECEIPT' | 'THANK_YOU' | 'HOTSPOT_VOUCHER' | 'REPORT' | 'GENERAL';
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
