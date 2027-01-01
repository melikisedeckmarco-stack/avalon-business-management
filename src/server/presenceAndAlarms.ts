import type http from 'node:http';
import { isIP } from 'node:net';
import type express from 'express';
import * as webpush from 'web-push';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ackDeviceAlarm,
  cancelDeviceAlarm,
  createDeviceAlarm,
  deleteGpsAnchor,
  deleteGpsWaypoints,
  deleteWebPushSubscription,
  enqueueOutboxMessage,
  findAuthSessionBySid,
  findDeviceAlarmById,
  findStoredUserById,
  getBranchAndBusinessNamesLight,
  getLatestGpsWaypointForUser,
  getOrCreateWebPushVapidConfig,
  getStoredUsers,
  listActiveAlarmsForUser,
  listAllDevicePresence,
  listGpsAnchors,
  listGpsWaypointsForUser,
  listHotspotRouters,
  listRecentAlarmsForFleet,
  listUserAuthSessions,
  listWebPushSubscriptionsForUser,
  purgeOldDeviceAlarms,
  purgeOldGpsWaypoints,
  recordGpsWaypoint,
  touchAuthSessionLastSeen,
  updateDevicePresenceLabel,
  upsertDevicePresence,
  upsertGpsAnchor,
  upsertWebPushSubscription,
  type StoredDevicePresence,
} from '../db/sqliteStore.ts';
import type {
  AdminPresenceSnapshot,
  DeviceAlarmRecord,
  DeviceLocationInfo,
  GpsAnchorType,
  GpsBranchRegistryItem,
  GpsOverviewResponse,
  GpsRouterRegistryItem,
  GpsStaffLiveItem,
  LocationSource,
  PresenceSessionInfo,
  PresenceStaffSummary,
} from '../presenceTypes.ts';
import type { UserAccount } from '../types.ts';
import {
  decodeAndVerifySessionToken,
  parseCookieHeader,
  parseDeviceLabelFromUserAgent,
  resolveClientIp,
  SESSION_COOKIE_NAME,
} from './authSecurity.ts';

interface AuthedRequest extends express.Request {
  authUser?: UserAccount;
  authToken?: string;
  authSessionId?: string;
  authDeviceId?: string;
  authDeviceLabel?: string;
  authTransport?: 'bearer' | 'cookie';
}

interface PresenceSocketMeta {
  ws: WebSocket;
  sid: string;
  userId: string;
  userName: string;
  role: string;
  deviceId: string;
  deviceLabel: string;
  ipAddress: string;
  connectedAtMs: number;
  isAlive: boolean;
}

const ONLINE_HEARTBEAT_WINDOW_MS = 90_000;
const WS_PATH = '/api/presence/ws';
const WS_AUTH_TIMEOUT_MS = 5_000;
const WS_PING_INTERVAL_MS = 25_000;

// In-memory active sockets & reverse-geocode cache (kept bounded for 512MB VPS)
const socketsBySid = new Map<string, Set<PresenceSocketMeta>>();
const geocodeCache = new Map<string, string>();
const geocodeInFlight = new Set<string>();
let lastGeocodeRequestAt = 0;

// Lightweight latest speed/heading telemetry keyed by sid
const motionBySid = new Map<string, { speedMps: number | null; headingDeg: number | null }>();

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

interface IpGeoEntry {
  label: string;
  lat: number | null;
  lng: number | null;
  expiresAtMs: number;
}
const ipGeoCache = new Map<string, IpGeoEntry>();
const ipGeoInFlight = new Set<string>();
const IP_GEO_TTL_MS = 12 * 60 * 60 * 1000;

function isPublicRoutableIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^::ffff:/i, '');
  const version = isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return false;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a >= 224) return false;
    return true;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return false;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return false;
    }
    return true;
  }
  return false;
}

function asTrimmedString(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function asFiniteCoord(val: unknown, min: number, max: number): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  if (val < min || val > max) return null;
  return val;
}

function sanitizeHostHeader(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.split(',')[0].trim().toLowerCase();
}

function isAllowedWsOrigin(req: http.IncomingMessage, trustProxy: number | false): boolean {
  const originRaw = req.headers.origin;
  if (!originRaw || typeof originRaw !== 'string') {
    return true;
  }
  let originHost = '';
  try {
    originHost = new URL(originRaw).host.toLowerCase();
  } catch {
    return false;
  }
  const hostHeader = sanitizeHostHeader(req.headers.host);
  if (hostHeader && originHost === hostHeader) {
    return true;
  }
  if (trustProxy) {
    const fwdHost = sanitizeHostHeader(req.headers['x-forwarded-host']);
    if (fwdHost && originHost === fwdHost) {
      return true;
    }
  }
  return false;
}

function registerSocket(meta: PresenceSocketMeta): void {
  let set = socketsBySid.get(meta.sid);
  if (!set) {
    set = new Set();
    socketsBySid.set(meta.sid, set);
  }
  set.add(meta);
}

function unregisterSocket(meta: PresenceSocketMeta): boolean {
  const set = socketsBySid.get(meta.sid);
  if (!set) return false;
  set.delete(meta);
  if (set.size === 0) {
    socketsBySid.delete(meta.sid);
    return true;
  }
  return false;
}

function sendJsonSafe(ws: WebSocket, payload: unknown): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Socket may have closed concurrently
  }
}

function broadcastToOwners(payload: unknown): void {
  for (const set of socketsBySid.values()) {
    for (const sock of set) {
      if (sock.role === 'OWNER') {
        sendJsonSafe(sock.ws, payload);
      }
    }
  }
}

export function broadcastOwnerSecurityEvent(payload: Record<string, unknown>): void {
  broadcastToOwners(payload);
}

function sendToUser(
  userId: string,
  payload: unknown,
  targetSid?: string | null
): number {
  let count = 0;
  for (const [sid, set] of socketsBySid.entries()) {
    if (targetSid && sid !== targetSid) continue;
    for (const sock of set) {
      if (sock.userId === userId && sock.ws.readyState === WebSocket.OPEN) {
        sendJsonSafe(sock.ws, payload);
        count += 1;
      }
    }
  }
  return count;
}

export function disconnectSessionSockets(sid: string): void {
  const set = socketsBySid.get(sid);
  if (!set) return;
  for (const sock of Array.from(set)) {
    unregisterSocket(sock);
    try {
      sock.ws.close(4401, 'Session revoked');
    } catch {
      // Ignore close error
    }
  }
}

export function disconnectUserSockets(userId: string): void {
  for (const set of Array.from(socketsBySid.values())) {
    for (const sock of Array.from(set)) {
      if (sock.userId === userId) {
        unregisterSocket(sock);
        try {
          sock.ws.close(4401, 'Account signed out');
        } catch {
          // Ignore close error
        }
      }
    }
  }
}

function formatLocationFromPresence(
  presence: StoredDevicePresence | undefined,
  branchName: string
): DeviceLocationInfo {
  if (
    presence &&
    presence.lat !== null &&
    presence.lng !== null &&
    presence.locationSource === 'GPS'
  ) {
    return {
      lat: presence.lat,
      lng: presence.lng,
      accuracyM: presence.accuracyM,
      label: presence.locationLabel,
      source: 'GPS',
      updatedAt: presence.locationUpdatedAt,
    };
  }
  if (presence && presence.locationSource === 'IP' && presence.locationLabel) {
    return {
      lat: presence.lat,
      lng: presence.lng,
      accuracyM: presence.accuracyM,
      label: presence.locationLabel,
      source: 'IP',
      updatedAt: presence.locationUpdatedAt,
    };
  }
  if (branchName && branchName.trim() && branchName.trim() !== 'All Branches') {
    return {
      lat: null,
      lng: null,
      accuracyM: null,
      label: branchName.trim(),
      source: 'BRANCH',
      updatedAt: presence?.locationUpdatedAt || null,
    };
  }
  return {
    lat: null,
    lng: null,
    accuracyM: null,
    label: null,
    source: 'NONE',
    updatedAt: null,
  };
}

function maybeReverseGeocodeInBackground(
  sid: string,
  userId: string,
  lat: number,
  lng: number
): void {
  // Round to 3 decimal places (~110m grid) for bounded cache & polite API usage
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const cached = geocodeCache.get(key);
  if (cached) {
    updateDevicePresenceLabel(sid, cached);
    return;
  }
  if (geocodeInFlight.has(key)) return;
  const nowMs = Date.now();
  if (nowMs - lastGeocodeRequestAt < 1500) return;

  lastGeocodeRequestAt = nowMs;
  geocodeInFlight.add(key);

  const safeLat = Number(lat.toFixed(5));
  const safeLng = Number(lng.toFixed(5));
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
    String(safeLat)
  )}&lon=${encodeURIComponent(String(safeLng))}&zoom=16&accept-language=sw,en`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  void fetch(url, {
    method: 'GET',
    headers: {
      'User-Agent': 'AVALON-POS-Presence/1.0 (https://avalon-tz.duckdns.org)',
      Accept: 'application/json',
    },
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok) return;
      const data = (await res.json()) as {
        name?: string;
        display_name?: string;
        address?: Record<string, string | undefined>;
      };
      const addr = data.address || {};
      const parts = [
        addr.suburb || addr.neighbourhood || addr.quarter || addr.village || addr.road || '',
        addr.city_district || addr.town || addr.city || addr.county || '',
        addr.state || '',
      ]
        .map((p) => p.trim())
        .filter(Boolean);
      const uniqueParts = parts.filter((p, idx) => parts.indexOf(p) === idx);
      const label =
        uniqueParts.slice(0, 2).join(', ') ||
        (data.name ? data.name.trim() : '') ||
        (data.display_name ? data.display_name.split(',').slice(0, 2).join(',').trim() : '');
      if (label) {
        if (geocodeCache.size >= 300) {
          const firstKey = geocodeCache.keys().next().value;
          if (firstKey) geocodeCache.delete(firstKey);
        }
        geocodeCache.set(key, label.slice(0, 140));
        updateDevicePresenceLabel(sid, label);
        broadcastToOwners({
          type: 'presence:changed',
          userId,
          sid,
          locationLabel: label.slice(0, 140),
          serverTime: new Date().toISOString(),
        });
      }
    })
    .catch(() => {
      // Ignore reverse-geocode network hiccups; raw coordinates remain available
    })
    .finally(() => {
      clearTimeout(timer);
      geocodeInFlight.delete(key);
    });
}

function recordHeartbeat(params: {
  sid: string;
  userId: string;
  ipAddress: string;
  body: Record<string, unknown>;
  fallbackBranchName?: string;
}): StoredDevicePresence {
  const lat = asFiniteCoord(params.body.lat, -90, 90);
  const lng = asFiniteCoord(params.body.lng, -180, 180);
  const accuracyRaw = params.body.accuracyM;
  const accuracyM =
    typeof accuracyRaw === 'number' && Number.isFinite(accuracyRaw) && accuracyRaw >= 0
      ? accuracyRaw
      : null;
  const speedRaw = params.body.speedMps;
  const speedMps =
    typeof speedRaw === 'number' && Number.isFinite(speedRaw) && speedRaw >= 0 && speedRaw <= 150
      ? Number(speedRaw.toFixed(2))
      : null;
  const headingRaw = params.body.headingDeg;
  const headingDeg =
    typeof headingRaw === 'number' && Number.isFinite(headingRaw)
      ? Number((((headingRaw % 360) + 360) % 360).toFixed(1))
      : null;
  if (speedMps !== null || headingDeg !== null) {
    motionBySid.set(params.sid, { speedMps, headingDeg });
  }
  const rawSource = asTrimmedString(params.body.locationSource, 16).toUpperCase();
  const locationSource: LocationSource =
    lat !== null && lng !== null
      ? 'GPS'
      : rawSource === 'BRANCH'
      ? 'BRANCH'
      : 'NONE';
  const appRoute = asTrimmedString(params.body.appRoute, 64) || null;
  const cachedLabel =
    lat !== null && lng !== null
      ? geocodeCache.get(`${lat.toFixed(3)},${lng.toFixed(3)}`) || null
      : null;

  const updated = upsertDevicePresence({
    sid: params.sid,
    userId: params.userId,
    lat,
    lng,
    accuracyM,
    locationLabel: cachedLabel || (locationSource === 'BRANCH' ? params.fallbackBranchName || null : null),
    locationSource,
    appRoute,
  });

  // Record breadcrumb trail when GPS fix is reasonably accurate & moved >= 15m (or >= 5 min)
  if (lat !== null && lng !== null && (accuracyM === null || accuracyM <= 250)) {
    const lastWp = getLatestGpsWaypointForUser(params.userId);
    const nowMs = Date.now();
    const lastMs = lastWp ? Date.parse(lastWp.recordedAt) : 0;
    const distM = lastWp ? haversineMeters(lastWp.lat, lastWp.lng, lat, lng) : Infinity;
    if (!lastWp || distM >= 15 || (Number.isFinite(lastMs) && nowMs - lastMs >= 5 * 60 * 1000)) {
      recordGpsWaypoint({
        userId: params.userId,
        sid: params.sid,
        lat,
        lng,
        accuracyM,
        speedMps,
        headingDeg,
        source: 'GPS',
        recordedAt: updated.heartbeatAt,
      });
    }
  }

  touchAuthSessionLastSeen(params.sid, {
    minIntervalMs: 30_000,
    ipAddress: params.ipAddress,
  });

  if (lat !== null && lng !== null && !cachedLabel) {
    maybeReverseGeocodeInBackground(params.sid, params.userId, lat, lng);
  } else if (updated.locationSource !== 'GPS' && params.ipAddress) {
    maybeLookupIpLocationInBackground(params.sid, params.userId, params.ipAddress);
  }

  return updated;
}

function maybeLookupIpLocationInBackground(
  sid: string,
  userId: string,
  rawIp: string
): void {
  const ip = rawIp.trim().replace(/^::ffff:/i, '');
  if (!isPublicRoutableIp(ip)) return;

  const nowMs = Date.now();
  const cached = ipGeoCache.get(ip);
  if (cached && cached.expiresAtMs > nowMs) {
    upsertDevicePresence({
      sid,
      userId,
      lat: cached.lat,
      lng: cached.lng,
      locationLabel: cached.label,
      locationSource: 'IP',
    });
    return;
  }
  if (ipGeoInFlight.has(ip)) return;
  ipGeoInFlight.add(ip);

  const url = `https://ipwho.is/${encodeURIComponent(ip)}?fields=success,city,region,country,latitude,longitude`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  void fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok) return;
      const data = (await res.json()) as {
        success?: boolean;
        city?: string;
        region?: string;
        country?: string;
        latitude?: number;
        longitude?: number;
      };
      if (!data.success) return;
      const parts = [data.city, data.region, data.country]
        .map((p) => (typeof p === 'string' ? p.trim() : ''))
        .filter(Boolean);
      const uniqueParts = parts.filter((p, idx) => parts.indexOf(p) === idx);
      const label = uniqueParts.slice(0, 2).join(', ');
      if (!label) return;
      const lat =
        typeof data.latitude === 'number' && Number.isFinite(data.latitude)
          ? Number(data.latitude.toFixed(4))
          : null;
      const lng =
        typeof data.longitude === 'number' && Number.isFinite(data.longitude)
          ? Number(data.longitude.toFixed(4))
          : null;

      if (ipGeoCache.size >= 200) {
        const firstKey = ipGeoCache.keys().next().value;
        if (firstKey) ipGeoCache.delete(firstKey);
      }
      ipGeoCache.set(ip, {
        label: label.slice(0, 140),
        lat,
        lng,
        expiresAtMs: Date.now() + IP_GEO_TTL_MS,
      });

      upsertDevicePresence({
        sid,
        userId,
        lat,
        lng,
        locationLabel: label,
        locationSource: 'IP',
      });

      broadcastToOwners({
        type: 'presence:changed',
        userId,
        sid,
        locationLabel: label.slice(0, 140),
        serverTime: new Date().toISOString(),
      });
    })
    .catch(() => {
      // Ignore network hiccups; branch fallback remains available
    })
    .finally(() => {
      clearTimeout(timer);
      ipGeoInFlight.delete(ip);
    });
}

function buildAdminPresenceSnapshot(currentSid?: string): AdminPresenceSnapshot {
  const nowMs = Date.now();
  const users = getStoredUsers();
  const presenceBySid = new Map<string, StoredDevicePresence>();
  for (const row of listAllDevicePresence()) {
    presenceBySid.set(row.sid, row);
  }

  const recentAlarms = listRecentAlarmsForFleet(nowMs - 24 * 60 * 60 * 1000);
  const activeAlarms = recentAlarms.filter(
    (a) => a.status === 'RINGING' && a.expiresAt > nowMs
  );

  const fleetSessions: PresenceSessionInfo[] = [];
  const staffSummaries: PresenceStaffSummary[] = [];

  for (const u of users) {
    const profile = u.profile;
    const userSessions = listUserAuthSessions(profile.id, { nowMs });
    const userRecentAlarms = recentAlarms.filter((a) => a.targetUserId === profile.id);
    const userActiveAlarm =
      activeAlarms.find((a) => a.targetUserId === profile.id && a.targetSid === null) ||
      activeAlarms.find((a) => a.targetUserId === profile.id) ||
      null;
    const lastAlarm = userRecentAlarms[0] || null;

    let userOnlineCount = 0;
    let latestSeenMs = 0;
    let latestSeenIso: string | null = null;
    let latestDeviceLabel: string | null = null;
    let latestAppRoute: string | null = null;
    let bestLocation: DeviceLocationInfo = formatLocationFromPresence(
      undefined,
      profile.branchName
    );
    let bestLocationScore = bestLocation.source === 'BRANCH' ? 1 : 0;

    for (const s of userSessions) {
      const presence = presenceBySid.get(s.sid);
      const liveSet = socketsBySid.get(s.sid);
      const liveSocketCount = liveSet ? liveSet.size : 0;
      const hbMs = presence ? Date.parse(presence.heartbeatAt) : 0;
      const sessMs = Date.parse(s.lastSeenAt);
      const effectiveSeenMs = Math.max(
        Number.isFinite(hbMs) ? hbMs : 0,
        Number.isFinite(sessMs) ? sessMs : 0
      );
      const isOnline =
        liveSocketCount > 0 ||
        (effectiveSeenMs > 0 && nowMs - effectiveSeenMs <= ONLINE_HEARTBEAT_WINDOW_MS);

      if (isOnline) userOnlineCount += 1;

      const loc = formatLocationFromPresence(presence, profile.branchName);
      const locScore =
        loc.source === 'GPS'
          ? isOnline
            ? 5
            : 4
          : loc.source === 'IP'
          ? isOnline
            ? 3
            : 2
          : loc.source === 'BRANCH'
          ? 1
          : 0;
      if (locScore > bestLocationScore) {
        bestLocation = loc;
        bestLocationScore = locScore;
      } else if (
        locScore === bestLocationScore &&
        loc.updatedAt &&
        (!bestLocation.updatedAt || loc.updatedAt > bestLocation.updatedAt)
      ) {
        bestLocation = loc;
      }

      if (effectiveSeenMs > latestSeenMs) {
        latestSeenMs = effectiveSeenMs;
        latestSeenIso = new Date(effectiveSeenMs).toISOString();
        latestDeviceLabel = s.deviceLabel;
        latestAppRoute = presence?.appRoute || null;
      }

      const sessionAlarm =
        activeAlarms.find(
          (a) =>
            a.targetUserId === profile.id &&
            (a.targetSid === s.sid || a.targetSid === null)
        ) || null;

      fleetSessions.push({
        sid: s.sid,
        userId: profile.id,
        deviceId: s.deviceId,
        deviceLabel: s.deviceLabel,
        ipAddress: s.ipAddress,
        createdAt: s.createdAt,
        lastSeenAt: effectiveSeenMs > 0 ? new Date(effectiveSeenMs).toISOString() : s.lastSeenAt,
        expiresAt: s.expiresAt,
        isCurrent: Boolean(currentSid && s.sid === currentSid),
        userName: profile.name,
        userEmail: profile.email,
        userRole: profile.role,
        branchName: profile.branchName,
        isOnline,
        liveSocketCount,
        appRoute: presence?.appRoute || null,
        location: loc,
        activeAlarm: sessionAlarm,
      });
    }

    staffSummaries.push({
      userId: profile.id,
      name: profile.name,
      role: profile.role,
      branchName: profile.branchName,
      isOnline: userOnlineCount > 0,
      onlineDeviceCount: userOnlineCount,
      totalActiveSessions: userSessions.length,
      lastSeenAt: latestSeenIso,
      latestLocation: bestLocation,
      latestDeviceLabel,
      latestAppRoute,
      activeAlarm: userActiveAlarm,
      lastAlarm,
    });
  }

  fleetSessions.sort((a, b) => {
    if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
    return Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
  });

  return {
    serverTime: new Date(nowMs).toISOString(),
    onlineUsersCount: staffSummaries.filter((s) => s.isOnline).length,
    onlineDevicesCount: fleetSessions.filter((s) => s.isOnline).length,
    staff: staffSummaries,
    fleetSessions,
  };
}

export function registerPresenceAndAlarmRoutes(
  app: express.Express,
  httpServer: http.Server,
  requireAuth: express.RequestHandler,
  trustProxy: number | false
): { stop: () => void } {
  // Periodic cleanup of expired alarms & old GPS trail waypoints (keeps 512MB VPS DB lean)
  purgeOldDeviceAlarms();
  purgeOldGpsWaypoints();

  // REST: Built-in Precision GPS & GIS Overview (Staff see own + anchors; Owner sees full fleet)
  app.get('/api/gps/overview', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const isOwner = actor.role === 'OWNER';
    const snap = buildAdminPresenceSnapshot(req.authSessionId);
    const anchors = listGpsAnchors();
    const routersRaw = listHotspotRouters();
    const light = getBranchAndBusinessNamesLight();
    const usersById = new Map(getStoredUsers().map((u) => [u.profile.id, u.profile]));

    const anchorByEntityKey = new Map<string, typeof anchors[number]>();
    for (const a of anchors) {
      if (a.entityId) anchorByEntityKey.set(`${a.entityType}:${a.entityId}`, a);
    }

    const routers: GpsRouterRegistryItem[] = routersRaw.map((r) => ({
      id: r.id,
      name: r.name,
      routerType: r.routerType,
      ssid: r.ssid,
      branchId: r.branchId || null,
      ipOrHost: r.ipOrHost || null,
      active: r.active,
      anchor: anchorByEntityKey.get(`ROUTER:${r.id}`) || null,
    }));

    const branches: GpsBranchRegistryItem[] = [
      ...light.moneyBranches.map((b) => ({
        id: b.id,
        name: b.name,
        source: 'MONEY' as const,
        locationLabel: b.code,
        anchor: anchorByEntityKey.get(`BRANCH:${b.id}`) || null,
      })),
      ...light.bizBranches.map((b) => ({
        id: b.id,
        name: b.name,
        source: 'BUSINESS' as const,
        locationLabel: b.code,
        anchor: anchorByEntityKey.get(`BRANCH:${b.id}`) || null,
      })),
    ];

    const visibleStaff = isOwner
      ? snap.staff
      : snap.staff.filter((s) => s.userId === actor.id);

    const staffLocations: GpsStaffLiveItem[] = visibleStaff.map((s) => {
      const profile = usersById.get(s.userId);
      const userSess = snap.fleetSessions.filter((sess) => sess.userId === s.userId);
      const latestSess = userSess[0];
      const motion = latestSess ? motionBySid.get(latestSess.sid) : undefined;

      let nearestAnchorId: string | null = null;
      let nearestAnchorName: string | null = null;
      let nearestAnchorType: GpsAnchorType | null = null;
      let distanceToNearestM: number | null = null;
      let insideGeofence = false;

      if (s.latestLocation.lat !== null && s.latestLocation.lng !== null && anchors.length > 0) {
        for (const a of anchors) {
          const d = haversineMeters(
            s.latestLocation.lat,
            s.latestLocation.lng,
            a.lat,
            a.lng
          );
          if (distanceToNearestM === null || d < distanceToNearestM) {
            distanceToNearestM = d;
            nearestAnchorId = a.id;
            nearestAnchorName = a.name;
            nearestAnchorType = a.entityType;
            insideGeofence = d <= a.geofenceRadiusM;
          }
        }
      }

      return {
        ...s,
        speedMps: motion?.speedMps ?? null,
        headingDeg: motion?.headingDeg ?? null,
        nearestAnchorId,
        nearestAnchorName,
        nearestAnchorType,
        distanceToNearestM,
        insideGeofence,
        avatarUrl: profile?.avatarUrl || null,
      };
    });

    const payload: GpsOverviewResponse = {
      serverTime: snap.serverTime,
      isOwner,
      staffLocations,
      anchors,
      routers,
      branches,
    };
    res.json(payload);
  });

  // REST: 24h movement breadcrumb trail (Owner can query any staff; staff only their own)
  app.get('/api/gps/trail', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const reqUserId = asTrimmedString(req.query.userId, 128) || actor.id;
    if (reqUserId !== actor.id && actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can inspect another employee trail.' });
      return;
    }
    const hoursRaw = Number(req.query.hours || 24);
    const hours = Number.isFinite(hoursRaw) ? Math.max(1, Math.min(168, hoursRaw)) : 24;
    const waypoints = listGpsWaypointsForUser(reqUserId, hours, 400);
    let totalDistanceM = 0;
    for (let i = 1; i < waypoints.length; i += 1) {
      totalDistanceM += haversineMeters(
        waypoints[i - 1].lat,
        waypoints[i - 1].lng,
        waypoints[i].lat,
        waypoints[i].lng
      );
    }
    res.json({
      userId: reqUserId,
      hours,
      totalDistanceM,
      waypoints,
    });
  });

  // REST: Owner-only create/update GPS anchor (Wi-Fi router, branch, or geofence zone)
  app.post('/api/gps/anchors', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can pin or calibrate GPS anchors.' });
      return;
    }
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const rawType = asTrimmedString(body.entityType, 16).toUpperCase();
    const entityType: GpsAnchorType =
      rawType === 'ROUTER' || rawType === 'BRANCH' ? rawType : 'ZONE';
    const lat = asFiniteCoord(body.lat, -90, 90);
    const lng = asFiniteCoord(body.lng, -180, 180);
    if (lat === null || lng === null) {
      res.status(400).json({ error: 'Valid latitude and longitude are required.' });
      return;
    }
    const name = asTrimmedString(body.name, 120);
    if (!name) {
      res.status(400).json({ error: 'Anchor name is required.' });
      return;
    }
    const geofenceRaw = Number(body.geofenceRadiusM);
    const coverageRaw =
      body.coverageRadiusM !== null && body.coverageRadiusM !== undefined
        ? Number(body.coverageRadiusM)
        : NaN;

    const anchor = upsertGpsAnchor({
      id: asTrimmedString(body.id, 128) || null,
      entityType,
      entityId: asTrimmedString(body.entityId, 128) || null,
      name,
      lat,
      lng,
      geofenceRadiusM: Number.isFinite(geofenceRaw) ? geofenceRaw : 100,
      coverageRadiusM: Number.isFinite(coverageRaw) ? coverageRaw : undefined,
      notes: asTrimmedString(body.notes, 300) || null,
      updatedBy: actor.name,
    });

    broadcastToOwners({
      type: 'presence:changed',
      userId: actor.id,
      anchorId: anchor.id,
      serverTime: anchor.updatedAt,
    });

    res.status(201).json({ anchor });
  });

  // REST: Owner-only delete GPS anchor
  app.delete('/api/gps/anchors/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can remove GPS anchors.' });
      return;
    }
    const id = asTrimmedString(req.params.id, 128);
    if (!id) {
      res.status(400).json({ error: 'Anchor ID is required.' });
      return;
    }
    const deleted = deleteGpsAnchor(id);
    if (!deleted) {
      res.status(404).json({ error: 'GPS anchor not found.' });
      return;
    }
    broadcastToOwners({
      type: 'presence:changed',
      userId: actor.id,
      anchorDeletedId: id,
      serverTime: new Date().toISOString(),
    });
    res.json({ ok: true, id });
  });

  // REST: Owner-only clear historical GPS trail waypoints
  app.delete('/api/gps/trail', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can delete GPS trail history.' });
      return;
    }
    const userId = asTrimmedString(req.query.userId, 128) || undefined;
    const beforeIso = asTrimmedString(req.query.beforeIso, 64) || undefined;
    const deletedCount = deleteGpsWaypoints({ userId, beforeIso });
    broadcastToOwners({
      type: 'presence:changed',
      userId: actor.id,
      serverTime: new Date().toISOString(),
    });
    res.json({ ok: true, deletedCount });
  });

  // REST: Staff/Owner device heartbeat (also serves as fallback if WS is blocked)
  app.post('/api/presence/heartbeat', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const sid = req.authSessionId;
    if (!sid) {
      res.status(400).json({ error: 'Active session ID is required.' });
      return;
    }
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const updated = recordHeartbeat({
      sid,
      userId: actor.id,
      ipAddress: resolveClientIp(req),
      body,
      fallbackBranchName: actor.branchName,
    });

    broadcastToOwners({
      type: 'presence:changed',
      userId: actor.id,
      sid,
      isOnline: true,
      serverTime: updated.heartbeatAt,
    });

    const activeAlarms = listActiveAlarmsForUser(actor.id, sid);
    res.json({
      ok: true,
      serverTime: updated.heartbeatAt,
      location: formatLocationFromPresence(updated, actor.branchName),
      activeAlarms,
    });
  });

  // REST: Owner-only live presence & fleet snapshot
  app.get('/api/admin/presence', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can inspect live staff presence.' });
      return;
    }
    res.json(buildAdminPresenceSnapshot(req.authSessionId));
  });

  const ensureVapidConfigured = () => {
    const cfg = getOrCreateWebPushVapidConfig(() => webpush.generateVAPIDKeys());
    webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
    return cfg;
  };

  const sendAlarmWebPushToUser = async (
    targetUserId: string,
    targetSid: string | null,
    alarm: DeviceAlarmRecord
  ): Promise<{ pushSentCount: number; pushFailedCount: number }> => {
    const subs = listWebPushSubscriptionsForUser(targetUserId, targetSid);
    if (subs.length === 0) {
      return { pushSentCount: 0, pushFailedCount: 0 };
    }
    try {
      ensureVapidConfigured();
    } catch {
      return { pushSentCount: 0, pushFailedCount: subs.length };
    }
    const payload = JSON.stringify({
      type: 'AVALON_ALARM',
      alarmId: alarm.id,
      senderName: alarm.senderName,
      message: alarm.message,
      createdAt: alarm.createdAt,
      url: '/',
    });
    let pushSentCount = 0;
    let pushFailedCount = 0;
    await Promise.all(
      subs.map(async (subRec) => {
        try {
          const parsedSub = JSON.parse(subRec.subscriptionJson) as webpush.PushSubscription;
          await webpush.sendNotification(parsedSub, payload, {
            TTL: 180,
            urgency: 'high',
          });
          pushSentCount += 1;
        } catch (err: unknown) {
          pushFailedCount += 1;
          const statusCode =
            err && typeof err === 'object' && 'statusCode' in err
              ? Number((err as { statusCode?: number }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            deleteWebPushSubscription(subRec.endpoint);
          }
        }
      })
    );
    return { pushSentCount, pushFailedCount };
  };

  // Web Push: public VAPID key + device subscription management
  app.get('/api/push/vapid-public-key', requireAuth, (_req, res) => {
    try {
      const cfg = ensureVapidConfigured();
      res.json({ publicKey: cfg.publicKey });
    } catch {
      res.status(500).json({ error: 'Failed to load Web Push public key.' });
    }
  });

  app.post('/api/push/subscribe', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const sub =
      body.subscription && typeof body.subscription === 'object'
        ? (body.subscription as Record<string, unknown>)
        : body;
    const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint.trim() : '';
    const keys =
      sub.keys && typeof sub.keys === 'object'
        ? (sub.keys as Record<string, unknown>)
        : null;
    if (
      !endpoint ||
      !endpoint.startsWith('https://') ||
      !keys ||
      typeof keys.p256dh !== 'string' ||
      typeof keys.auth !== 'string'
    ) {
      res.status(400).json({ error: 'Invalid Web Push subscription payload.' });
      return;
    }
    upsertWebPushSubscription({
      endpoint,
      userId: actor.id,
      sid: req.authSessionId || null,
      subscriptionJson: JSON.stringify({
        endpoint,
        expirationTime: sub.expirationTime ?? null,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
      }),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
    });
    res.json({ ok: true });
  });

  app.post('/api/push/unsubscribe', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (endpoint) {
      deleteWebPushSubscription(endpoint, actor.id);
    }
    res.json({ ok: true });
  });

  // REST: Owner-only trigger remote alarm on staff device(s)
  app.post('/api/admin/alarms', requireAuth, async (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can ring staff device alarms.' });
      return;
    }
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const targetUserId = asTrimmedString(body.targetUserId, 128);
    const targetSidRaw = asTrimmedString(body.targetSid, 128);
    const targetSid = targetSidRaw || null;
    const message =
      asTrimmedString(body.message, 240) || 'Owner anakuhitaji mara moja.';
    const smsMode = body.alsoSendSms;

    if (!targetUserId) {
      res.status(400).json({ error: 'Target staff user ID is required.' });
      return;
    }
    const targetUser = findStoredUserById(targetUserId);
    if (!targetUser || targetUser.profile.active === false) {
      res.status(404).json({ error: 'Target staff account not found or inactive.' });
      return;
    }
    if (targetSid) {
      const targetSession = findAuthSessionBySid(targetSid);
      if (
        !targetSession ||
        targetSession.userId !== targetUserId ||
        targetSession.revokedAt !== null
      ) {
        res.status(404).json({ error: 'Target device session not found or revoked.' });
        return;
      }
    }

    const alarm = createDeviceAlarm({
      targetUserId,
      targetSid,
      senderUserId: actor.id,
      senderName: actor.name,
      message,
    });

    const deliveredOnlineCount = sendToUser(
      targetUserId,
      { type: 'alarm:ring', alarm },
      targetSid
    );

    const { pushSentCount } = await sendAlarmWebPushToUser(
      targetUserId,
      targetSid,
      alarm
    );

    const targetPhone = (targetUser.profile.phone || '').trim();
    const shouldQueueSms =
      Boolean(targetPhone && targetPhone.replace(/\D/g, '').length >= 9) &&
      (smsMode === true || (smsMode !== false && deliveredOnlineCount === 0));

    let smsQueued = false;
    if (shouldQueueSms && targetPhone) {
      try {
        enqueueOutboxMessage({
          channel: 'SMS',
          recipient: targetPhone,
          subject: 'AVALON ALARM',
          body: `[AVALON ALARM] ${actor.name}: ${message}. Tafadhali fungua app ya AVALON na ubonyeze NIMEONA kuzima alarm.`,
          relatedEntityType: 'DEVICE_ALARM',
          relatedEntityId: alarm.id,
          messageKind: 'GENERAL',
          branchId: targetUser.profile.branchId || null,
          createdByUserId: actor.id,
          createdByName: actor.name,
        });
        smsQueued = true;
      } catch {
        // Non-fatal if outbox enqueue fails
      }
    }

    broadcastToOwners({
      type: 'alarm:updated',
      alarm,
      deliveredOnlineCount,
      pushSentCount,
      smsQueued,
    });

    res.status(201).json({
      alarm,
      deliveredOnlineCount,
      pushSentCount,
      smsQueued,
      targetPhoneLast4: targetPhone ? targetPhone.slice(-4) : null,
    });
  });

  // REST: Fetch active ringing alarms for current authenticated device/user
  app.get('/api/alarms/active', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const alarms = listActiveAlarmsForUser(actor.id, req.authSessionId || null);
    res.json({ alarms });
  });

  // REST: Acknowledge alarm (target user only)
  app.post('/api/alarms/:id/ack', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const alarmId = asTrimmedString(req.params.id, 128);
    if (!alarmId) {
      res.status(400).json({ error: 'Alarm ID is required.' });
      return;
    }
    const existing = findDeviceAlarmById(alarmId);
    if (!existing) {
      res.status(404).json({ error: 'Alarm not found.' });
      return;
    }
    if (existing.targetUserId !== actor.id) {
      res.status(403).json({ error: 'You can only acknowledge your own alarms.' });
      return;
    }
    const updated = ackDeviceAlarm({
      id: alarmId,
      targetUserId: actor.id,
      ackedSid: req.authSessionId || null,
      ackedDeviceLabel: req.authDeviceLabel || null,
    });
    if (!updated) {
      res.status(404).json({ error: 'Alarm not found.' });
      return;
    }
    sendToUser(actor.id, { type: 'alarm:acked', alarm: updated });
    broadcastToOwners({ type: 'alarm:acked', alarm: updated });
    res.json({ ok: true, alarm: updated });
  });

  // REST: Owner cancels an active ringing alarm
  app.post('/api/alarms/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can cancel staff alarms.' });
      return;
    }
    const alarmId = asTrimmedString(req.params.id, 128);
    if (!alarmId) {
      res.status(400).json({ error: 'Alarm ID is required.' });
      return;
    }
    const updated = cancelDeviceAlarm(alarmId);
    if (!updated) {
      res.status(404).json({ error: 'Alarm not found.' });
      return;
    }
    sendToUser(
      updated.targetUserId,
      { type: 'alarm:cancelled', alarm: updated },
      updated.targetSid
    );
    broadcastToOwners({ type: 'alarm:cancelled', alarm: updated });
    res.json({ ok: true, alarm: updated });
  });

  // WebSocket Server (noServer mode so Vite upgrade handler stays untouched)
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  const handleUpgrade = (
    req: http.IncomingMessage,
    socket: import('node:stream').Duplex,
    head: Buffer
  ) => {
    let pathname = '';
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      pathname = parsed.pathname;
    } catch {
      return;
    }
    if (pathname !== WS_PATH) {
      return;
    }
    if (!isAllowedWsOrigin(req, trustProxy)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };

  httpServer.on('upgrade', handleUpgrade);

  wss.on('connection', (ws, req) => {
    let meta: PresenceSocketMeta | null = null;
    let authTimer: NodeJS.Timeout | null = null;
    const rawFwd = req.headers['x-forwarded-for'];
    const fwdIp =
      trustProxy && typeof rawFwd === 'string'
        ? rawFwd.split(',')[0].trim()
        : '';
    const ipAddress = resolveClientIp({
      ip: fwdIp || undefined,
      socket: { remoteAddress: req.socket?.remoteAddress },
    });
    const uaLabel = parseDeviceLabelFromUserAgent(req.headers['user-agent']);

    const attachAuthenticated = (token: string): boolean => {
      const verified = decodeAndVerifySessionToken(token, { ipAddress });
      if (!verified || !verified.payload.sid) {
        return false;
      }
      if (meta) return true;
      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }
      const nextMeta: PresenceSocketMeta = {
        ws,
        sid: verified.payload.sid,
        userId: verified.user.id,
        userName: verified.user.name,
        role: verified.user.role,
        deviceId: verified.payload.deviceId || verified.user.deviceId,
        deviceLabel: verified.session?.deviceLabel || uaLabel,
        ipAddress,
        connectedAtMs: Date.now(),
        isAlive: true,
      };
      meta = nextMeta;
      registerSocket(nextMeta);

      upsertDevicePresence({
        sid: nextMeta.sid,
        userId: nextMeta.userId,
        locationSource: 'NONE',
      });

      const activeAlarms = listActiveAlarmsForUser(nextMeta.userId, nextMeta.sid);
      sendJsonSafe(ws, {
        type: 'init',
        sid: nextMeta.sid,
        serverTime: new Date().toISOString(),
        activeAlarms,
      });

      broadcastToOwners({
        type: 'presence:changed',
        userId: nextMeta.userId,
        sid: nextMeta.sid,
        isOnline: true,
        serverTime: new Date().toISOString(),
      });
      return true;
    };

    // Prefer HttpOnly session cookie immediately on upgrade
    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
    if (cookieToken && attachAuthenticated(cookieToken)) {
      // Authenticated via cookie
    } else {
      authTimer = setTimeout(() => {
        if (!meta) {
          try {
            ws.close(4401, 'Authentication timeout');
          } catch {
            // Ignore
          }
        }
      }, WS_AUTH_TIMEOUT_MS);
    }

    ws.on('pong', () => {
      if (meta) meta.isAlive = true;
    });

    ws.on('message', (raw) => {
      let msg: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(raw.toString('utf8'));
        if (parsed && typeof parsed === 'object') {
          msg = parsed as Record<string, unknown>;
        }
      } catch {
        return;
      }
      if (!msg) return;
      const msgType = asTrimmedString(msg.type, 32);

      if (!meta) {
        if (msgType === 'auth') {
          const token = asTrimmedString(msg.token, 4096);
          if (!token || !attachAuthenticated(token)) {
            try {
              ws.close(4401, 'Invalid session token');
            } catch {
              // Ignore
            }
          }
        }
        return;
      }

      if (msgType === 'ping') {
        meta.isAlive = true;
        sendJsonSafe(ws, { type: 'pong', serverTime: new Date().toISOString() });
        return;
      }

      if (msgType === 'heartbeat') {
        meta.isAlive = true;
        const userRec = findStoredUserById(meta.userId);
        if (!userRec || userRec.profile.active === false) {
          try {
            ws.close(4401, 'Account inactive');
          } catch {
            // Ignore
          }
          return;
        }
        const updated = recordHeartbeat({
          sid: meta.sid,
          userId: meta.userId,
          ipAddress: meta.ipAddress,
          body: msg,
          fallbackBranchName: userRec.profile.branchName,
        });
        broadcastToOwners({
          type: 'presence:changed',
          userId: meta.userId,
          sid: meta.sid,
          isOnline: true,
          serverTime: updated.heartbeatAt,
        });
        return;
      }

      if (msgType === 'ack_alarm') {
        const alarmId = asTrimmedString(msg.alarmId, 128);
        if (!alarmId) return;
        const existing = findDeviceAlarmById(alarmId);
        if (!existing || existing.targetUserId !== meta.userId) return;
        const updated: DeviceAlarmRecord | null = ackDeviceAlarm({
          id: alarmId,
          targetUserId: meta.userId,
          ackedSid: meta.sid,
          ackedDeviceLabel: meta.deviceLabel,
        });
        if (!updated) return;
        sendToUser(meta.userId, { type: 'alarm:acked', alarm: updated });
        broadcastToOwners({ type: 'alarm:acked', alarm: updated });
      }
    });

    ws.on('close', () => {
      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }
      if (!meta) return;
      const becameEmpty = unregisterSocket(meta);
      if (becameEmpty) {
        broadcastToOwners({
          type: 'presence:changed',
          userId: meta.userId,
          sid: meta.sid,
          isOnline: false,
          serverTime: new Date().toISOString(),
        });
      }
    });

    ws.on('error', () => {
      // Handled by close event
    });
  });

  const pingInterval = setInterval(() => {
    for (const set of Array.from(socketsBySid.values())) {
      for (const sock of Array.from(set)) {
        if (!sock.isAlive) {
          unregisterSocket(sock);
          try {
            sock.ws.terminate();
          } catch {
            // Ignore
          }
          broadcastToOwners({
            type: 'presence:changed',
            userId: sock.userId,
            sid: sock.sid,
            isOnline: false,
            serverTime: new Date().toISOString(),
          });
          continue;
        }
        sock.isAlive = false;
        try {
          sock.ws.ping();
        } catch {
          // Next sweep handles dead socket
        }
      }
    }
  }, WS_PING_INTERVAL_MS);

  const stop = () => {
    clearInterval(pingInterval);
    httpServer.off('upgrade', handleUpgrade);
    for (const set of Array.from(socketsBySid.values())) {
      for (const sock of Array.from(set)) {
        try {
          sock.ws.close(1001, 'Server shutting down');
        } catch {
          // Ignore
        }
      }
    }
    socketsBySid.clear();
    try {
      wss.close();
    } catch {
      // Ignore
    }
  };

  return { stop };
}
