import type http from 'node:http';
import { isIP } from 'node:net';
import type express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ackDeviceAlarm,
  cancelDeviceAlarm,
  createDeviceAlarm,
  findAuthSessionBySid,
  findDeviceAlarmById,
  findStoredUserById,
  getStoredUsers,
  listActiveAlarmsForUser,
  listAllDevicePresence,
  listRecentAlarmsForFleet,
  listUserAuthSessions,
  purgeOldDeviceAlarms,
  touchAuthSessionLastSeen,
  updateDevicePresenceLabel,
  upsertDevicePresence,
  type StoredDevicePresence,
} from '../db/sqliteStore.ts';
import type {
  AdminPresenceSnapshot,
  DeviceAlarmRecord,
  DeviceLocationInfo,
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
  // Periodic cleanup of expired alarms older than 7 days
  purgeOldDeviceAlarms();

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

  // REST: Owner-only trigger remote alarm on staff device(s)
  app.post('/api/admin/alarms', requireAuth, (req: AuthedRequest, res) => {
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
    broadcastToOwners({
      type: 'alarm:updated',
      alarm,
      deliveredOnlineCount,
    });

    res.status(201).json({ alarm, deliveredOnlineCount });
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
