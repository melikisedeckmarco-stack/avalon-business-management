export type LocationSource = 'GPS' | 'BRANCH' | 'IP' | 'NONE';

export type AlarmStatus = 'RINGING' | 'ACKED' | 'CANCELLED';

export interface DeviceLocationInfo {
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  label: string | null;
  source: LocationSource;
  updatedAt: string | null;
}

export interface DeviceAlarmRecord {
  id: string;
  targetUserId: string;
  targetSid: string | null;
  senderUserId: string;
  senderName: string;
  message: string;
  status: AlarmStatus;
  createdAt: string;
  ackedAt: string | null;
  ackedSid: string | null;
  ackedDeviceLabel: string | null;
  expiresAt: number;
}

export interface PresenceSessionInfo {
  sid: string;
  userId: string;
  deviceId: string;
  deviceLabel: string;
  ipAddress: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: number;
  isCurrent: boolean;
  userName?: string;
  userEmail?: string;
  userRole?: string;
  branchName?: string;
  isOnline: boolean;
  liveSocketCount: number;
  appRoute: string | null;
  location: DeviceLocationInfo;
  activeAlarm: DeviceAlarmRecord | null;
}

export interface PresenceStaffSummary {
  userId: string;
  name: string;
  role: string;
  branchName: string;
  isOnline: boolean;
  onlineDeviceCount: number;
  totalActiveSessions: number;
  lastSeenAt: string | null;
  latestLocation: DeviceLocationInfo;
  latestDeviceLabel: string | null;
  latestAppRoute: string | null;
  activeAlarm: DeviceAlarmRecord | null;
  lastAlarm: DeviceAlarmRecord | null;
}

export interface AdminPresenceSnapshot {
  serverTime: string;
  onlineUsersCount: number;
  onlineDevicesCount: number;
  staff: PresenceStaffSummary[];
  fleetSessions: PresenceSessionInfo[];
}
