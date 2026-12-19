export type LocationSource = 'GPS' | 'BRANCH' | 'IP' | 'NONE';

export type AlarmStatus = 'RINGING' | 'ACKED' | 'CANCELLED';

export type GpsAnchorType = 'ROUTER' | 'BRANCH' | 'ZONE';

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

export interface GpsAnchorRecord {
  id: string;
  entityType: GpsAnchorType;
  entityId: string | null;
  name: string;
  lat: number;
  lng: number;
  geofenceRadiusM: number;
  coverageRadiusM: number | null;
  notes: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

export interface GpsWaypointRecord {
  id: number;
  userId: string;
  sid: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  source: LocationSource;
  recordedAt: string;
}

export interface GpsStaffLiveItem extends PresenceStaffSummary {
  speedMps: number | null;
  headingDeg: number | null;
  nearestAnchorId: string | null;
  nearestAnchorName: string | null;
  nearestAnchorType: GpsAnchorType | null;
  distanceToNearestM: number | null;
  insideGeofence: boolean;
  avatarUrl: string | null;
}

export interface GpsRouterRegistryItem {
  id: string;
  name: string;
  routerType: string;
  ssid: string;
  branchId: string | null;
  ipOrHost: string | null;
  active: boolean;
  anchor: GpsAnchorRecord | null;
}

export interface GpsBranchRegistryItem {
  id: string;
  name: string;
  source: 'MONEY' | 'BUSINESS';
  locationLabel: string;
  anchor: GpsAnchorRecord | null;
}

export interface GpsOverviewResponse {
  serverTime: string;
  isOwner: boolean;
  staffLocations: GpsStaffLiveItem[];
  anchors: GpsAnchorRecord[];
  routers: GpsRouterRegistryItem[];
  branches: GpsBranchRegistryItem[];
}
