import type express from 'express';
import type {
  SecurityIncidentRecord,
  SecurityIncidentType,
} from '../hotspotAndMessagingTypes.ts';
import type { UserAccount } from '../types.ts';
import {
  appendMoneyAuditDirect,
  countRecentSecurityIncidentsForActor,
  enqueueOutboxMessage,
  findStoredUserById,
  getOwnerAlertPhones,
  recordSecurityIncident,
  updateSecurityIncidentStatus,
  upsertStoredUser,
} from '../db/sqliteStore.ts';
import {
  resolveClientIp,
  revokeAllUserSessions,
} from './authSecurity.ts';
import { dispatchOutboxItem } from './hotspotAndMessagingRoutes.ts';
import {
  broadcastOwnerSecurityEvent,
  disconnectUserSockets,
} from './presenceAndAlarms.ts';

interface AuthedRequest extends express.Request {
  authUser?: UserAccount;
  authDeviceId?: string;
}

// ============================================================================
// FORMATTING & ANTI-SPAM COOLDOWNS
// ============================================================================

const ALERT_COOLDOWN_MS = 45_000;
const alertCooldownMap = new Map<string, number>();

interface SlidingWindowBucket {
  count: number;
  resetAtMs: number;
}
const apiRateBuckets = new Map<string, SlidingWindowBucket>();
const bridgeAuthFailBuckets = new Map<string, SlidingWindowBucket>();
const forbiddenProbeBuckets = new Map<string, SlidingWindowBucket>();

function formatEatDateTime(date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Dar_es_Salaam',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date) + ' EAT';
  } catch {
    return date.toISOString();
  }
}

function checkSlidingLimit(
  map: Map<string, SlidingWindowBucket>,
  key: string,
  maxHits: number,
  windowMs: number
): { allowed: boolean; count: number; retryAfterSeconds: number } {
  const now = Date.now();
  if (map.size > 4000) {
    for (const [k, v] of map.entries()) {
      if (v.resetAtMs <= now) map.delete(k);
    }
    if (map.size > 8000) {
      let toDrop = map.size - 8000;
      for (const k of map.keys()) {
        map.delete(k);
        toDrop -= 1;
        if (toDrop <= 0) break;
      }
    }
  }
  const existing = map.get(key);
  if (!existing || existing.resetAtMs <= now) {
    map.set(key, { count: 1, resetAtMs: now + windowMs });
    return { allowed: true, count: 1, retryAfterSeconds: Math.ceil(windowMs / 1000) };
  }
  existing.count += 1;
  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
  return {
    allowed: existing.count <= maxHits,
    count: existing.count,
    retryAfterSeconds,
  };
}

// ============================================================================
// SIGNATURE DETECTION (SCANNERS, PATH TRAVERSAL, PROTOTYPE POLLUTION, SQLi/XSS)
// ============================================================================

const SCANNER_PATH_RE =
  /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|\.svn(?:\/|$)|\.hg(?:\/|$)|\.ssh(?:\/|$)|\.aws(?:\/|$)|wp-admin(?:\/|$)|wp-login\.php|wp-content(?:\/|$)|xmlrpc\.php|phpmyadmin(?:\/|$)|pma(?:\/|$)|cgi-bin(?:\/|$)|actuator(?:\/|$)|server-status(?:\/|$)|etc\/passwd|proc\/self\/environ)(?:$|\?|\/)/i;

const PATH_TRAVERSAL_RE = /(?:\.\.[\\/]|%2e%2e%2f|%2e%2e%5c|\x00|%00)/i;

const SQLI_XSS_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'SCRIPT_TAG_INJECTION', regex: /<\s*script\b[^>]*>/i },
  { label: 'JS_URI_INJECTION', regex: /javascript\s*:\s*(?:alert|confirm|prompt|eval|fetch|document\.|window\.)/i },
  { label: 'EVENT_HANDLER_XSS', regex: /<\s*(?:img|svg|iframe|object|embed|body)\b[^>]*\bon(?:error|load|mouseover|focus)\s*=/i },
  { label: 'SQL_UNION_SELECT', regex: /\bunion\s+(?:all\s+)?select\b[\s(]+(?:null|\d+|['"]|[a-z_*])/i },
  { label: 'SQL_TAUTOLOGY', regex: /['"]\s*(?:or|and)\s+(?:['"]?\d+['"]?\s*=\s*['"]?\d+['"]?|true\b)/i },
  { label: 'SQL_STACKED_DROP', regex: /;\s*(?:drop|truncate|alter)\s+(?:table|database|index)\b/i },
  { label: 'SQL_SCHEMA_PROBE', regex: /\b(?:sqlite_master|sqlite_temp_master|information_schema\.tables|pg_sleep\s*\(|waitfor\s+delay)\b/i },
];

const IGNORED_MEDIA_KEYS = new Set([
  'avatarurl',
  'idphotourl',
  'certificatephotourl',
  'passportphotourl',
  'nidaphotourl',
  'signaturedataurl',
  'photourl',
  'imageurl',
  'mediaurl',
  'databasedata',
  'snapshot',
  'rawimagebase64',
  'attachmentbase64',
  'pdfbase64',
]);

function inspectObjectForAttacks(
  value: unknown,
  depth = 0,
  fieldPath = ''
): { hit: string; field: string } | null {
  if (depth > 8 || value === null || value === undefined) return null;

  if (typeof value === 'string') {
    if (value.startsWith('data:image/') || value.startsWith('data:application/pdf')) {
      return null;
    }
    const sample = value.length > 4000 ? value.slice(0, 4000) : value;
    if (sample.includes('\0')) {
      return { hit: 'NULL_BYTE_INJECTION', field: fieldPath || 'payload' };
    }
    for (const pat of SQLI_XSS_PATTERNS) {
      if (pat.regex.test(sample)) {
        return { hit: pat.label, field: fieldPath || 'payload' };
      }
    }
    return null;
  }

  if (Array.isArray(value)) {
    const cap = Math.min(value.length, 60);
    for (let i = 0; i < cap; i += 1) {
      const res = inspectObjectForAttacks(value[i], depth + 1, `${fieldPath}[${i}]`);
      if (res) return res;
    }
    return null;
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const ownKeys = Object.keys(obj);
    for (const k of ownKeys) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
        return { hit: 'PROTOTYPE_POLLUTION', field: k };
      }
      if (IGNORED_MEDIA_KEYS.has(k.toLowerCase())) continue;
      const res = inspectObjectForAttacks(
        obj[k],
        depth + 1,
        fieldPath ? `${fieldPath}.${k}` : k
      );
      if (res) return res;
    }
  }
  return null;
}

function stripUnsafePrototypeKeys(value: unknown, depth = 0): void {
  if (depth > 8 || !value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      stripUnsafePrototypeKeys(value[i], depth + 1);
    }
    return;
  }
  const rec = value as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      delete rec[key];
      continue;
    }
    stripUnsafePrototypeKeys(rec[key], depth + 1);
  }
}

// ============================================================================
// REAL-TIME INTRUSION ENGINE + OWNER ORDINARY SMS & WHATSAPP ALERTS
// ============================================================================

export interface TriggerSecurityAlertInput {
  incidentType: SecurityIncidentType;
  severity: 'WARNING' | 'CRITICAL';
  blocked: boolean;
  actor?: UserAccount | null;
  actorEmailFallback?: string | null;
  actorNameFallback?: string | null;
  req?: express.Request;
  route?: string;
  method?: string;
  branchId?: string | null;
  deviceId?: string | null;
  ipAddress?: string | null;
  summary: string;
  details?: Record<string, unknown>;
  bypassCooldown?: boolean;
  evaluateAutoLock?: boolean;
  forceAutoLock?: boolean;
}

const INCIDENT_LABELS_SW: Record<SecurityIncidentType, string> = {
  BRUTE_FORCE_LOCKOUT: 'JARIBIO LA KUVUNJA NENO LA SIRI (BRUTE FORCE)',
  NEW_DEVICE_OR_IP_LOGIN: 'KUINGIA KUTOKA KIFAA AU IP MPYA',
  PRIVILEGE_ESCALATION_ATTEMPT: 'JARIBIO LA KUJIPA MADARAKA YA ADMIN/OWNER',
  UNAUTHORIZED_ENDPOINT_PROBE: 'JARIBIO LA KUINGIA SEHEMU ISIYORUHUSIWA',
  INJECTION_OR_SCANNER_PROBE: 'SHAMBULIO LA HACKING / INJECTION / SCANNER',
  RATE_LIMIT_FLOOD: 'MAOMBI MENGI KUPITA KIASI (FLOOD ATTACK)',
  STAFF_ACCOUNT_AUTO_LOCKED: 'AKAUNTI IMEFUNGWA KIOTOMATIKI KWA USALAMA',
  SENSITIVE_DATA_TAMPER_OR_DELETE: 'MABADILIKO HATARI YA KUMBUKUMBU/FEDHA',
  SETTINGS_TAMPER_ATTEMPT: 'JARIBIO LA KUBADILI MIPANGILIO YA ULINZI',
  UNREGISTERED_BRIDGE_ATTEMPT: 'JARIBIO LA KUTUMA SMS FEKI KWENYE BRIDGE',
};

export async function triggerSecurityAlert(
  input: TriggerSecurityAlertInput
): Promise<SecurityIncidentRecord> {
  const authedReq = input.req as AuthedRequest | undefined;
  const actor = input.actor ?? authedReq?.authUser ?? null;
  const ipAddress =
    input.ipAddress ?? (input.req ? resolveClientIp(input.req) : null) ?? 'unknown';
  const deviceId =
    input.deviceId ?? authedReq?.authDeviceId ?? actor?.deviceId ?? null;
  const route =
    input.route ??
    (input.req ? String(input.req.originalUrl || input.req.path || '').split('?')[0] : '/system');
  const method = input.method ?? input.req?.method ?? 'SYSTEM';
  const branchId = input.branchId ?? actor?.branchId ?? 'ALL';

  let autoLocked = Boolean(input.forceAutoLock);
  let effectiveSeverity = input.severity;

  if (
    (input.evaluateAutoLock || input.forceAutoLock) &&
    actor &&
    actor.role !== 'OWNER'
  ) {
    const recentCount = countRecentSecurityIncidentsForActor(actor.id, 10);
    const shouldLockNow =
      Boolean(input.forceAutoLock) ||
      (input.incidentType === 'PRIVILEGE_ESCALATION_ATTEMPT' && recentCount >= 1) ||
      recentCount >= 4;

    if (shouldLockNow) {
      const stored = findStoredUserById(actor.id);
      if (stored && stored.profile.role !== 'OWNER' && stored.profile.active !== false) {
        upsertStoredUser(
          { ...stored.profile, active: false },
          undefined,
          { isDemoAccount: stored.isDemoAccount }
        );
        revokeAllUserSessions(actor.id, 'AUTO_SECURITY_LOCKDOWN');
        disconnectUserSockets(actor.id);
        autoLocked = true;
        effectiveSeverity = 'CRITICAL';
      }
    }
  }

  let incident = recordSecurityIncident({
    incidentType: autoLocked && input.incidentType !== 'PRIVILEGE_ESCALATION_ATTEMPT'
      ? 'STAFF_ACCOUNT_AUTO_LOCKED'
      : input.incidentType,
    severity: effectiveSeverity,
    blocked: input.blocked,
    autoLocked,
    actorUserId: actor?.id ?? null,
    actorName: actor?.name ?? input.actorNameFallback ?? null,
    actorRole: actor?.role ?? null,
    actorEmail: actor?.email ?? input.actorEmailFallback ?? null,
    branchId,
    deviceId,
    ipAddress,
    route,
    method,
    summary: autoLocked
      ? `${input.summary} — Akaunti imefungwa kiotomatiki & sessions zote zimekatwa!`
      : input.summary,
    details: input.details,
  });

  if (authedReq && (authedReq as unknown as { res?: express.Response }).res) {
    (authedReq as unknown as { res: express.Response }).res.locals.securityAlertRecorded = true;
  }

  try {
    appendMoneyAuditDirect({
      userId: actor?.id || 'system-security-shield',
      userName: actor?.name || input.actorNameFallback || 'AVALON Anti-Hack Shield',
      userRole: actor?.role || 'MANAGER',
      branchId: branchId || 'ALL',
      deviceId: deviceId || 'security-firewall',
      action: 'PERMISSION_DENIED',
      summary: `[ANTI-HACK SHIELD · ${incident.incidentType}] ${incident.summary} (IP: ${ipAddress}, Route: ${method} ${route})`,
      severity: effectiveSeverity,
    });
  } catch {
    // Non-fatal
  }

  // Real-time WebSocket warning to all connected Owner screens
  try {
    broadcastOwnerSecurityEvent({
      type: 'security:intrusion',
      incident,
      serverTime: new Date().toISOString(),
    });
  } catch {
    // Non-fatal
  }

  // Dispatch ordinary cellular SMS + WhatsApp to Owner phones (rate-limited against spam unless critical lock/test)
  const cooldownKey = `${actor?.id || ipAddress || 'anon'}:${incident.incidentType}`;
  const nowMs = Date.now();
  const lastAlertAt = alertCooldownMap.get(cooldownKey) || 0;
  const skipDueToCooldown =
    !input.bypassCooldown && !autoLocked && nowMs - lastAlertAt < ALERT_COOLDOWN_MS;

  if (!skipDueToCooldown) {
    alertCooldownMap.set(cooldownKey, nowMs);
    if (alertCooldownMap.size > 2000) {
      for (const [k, ts] of alertCooldownMap.entries()) {
        if (nowMs - ts > ALERT_COOLDOWN_MS * 4) alertCooldownMap.delete(k);
      }
      if (alertCooldownMap.size > 4000) {
        let toDrop = alertCooldownMap.size - 4000;
        for (const k of alertCooldownMap.keys()) {
          alertCooldownMap.delete(k);
          toDrop -= 1;
          if (toDrop <= 0) break;
        }
      }
    }

    const ownerPhones = getOwnerAlertPhones();
    if (ownerPhones.length > 0) {
      const labelSw = INCIDENT_LABELS_SW[incident.incidentType] || incident.incidentType;
      const statusTag = autoLocked
        ? 'AKAUNTI IMEFUNGWA'
        : input.blocked
        ? 'SHAMBULIO LIMEZUIWA'
        : 'TAHADHARI YA USALAMA';
      const whoText = actor
        ? `${actor.name} (${actor.role}, ${actor.email})`
        : input.actorEmailFallback
        ? `${input.actorNameFallback || 'Mtu'} (${input.actorEmailFallback})`
        : 'Mtu asiyejulikana / Kabla ya Kuingia';

      const smsBody =
        `AVALON USALAMA [${statusTag}]\n` +
        `${labelSw}\n` +
        `Mhusika: ${whoText}\n` +
        `Muda: ${formatEatDateTime()}\n` +
        `IP: ${ipAddress || 'N/A'} | Kifaa: ${deviceId || 'N/A'}\n` +
        `Njia: ${method} ${route}\n` +
        `Maelezo: ${incident.summary}\n` +
        `Fungua AVALON -> Audit Logs kukagua au kufungua akaunti.`;

      let smsSentAny = false;
      let waSentAny = false;

      // Dispatch ordinary SMS first so SIM/Gateway phones get instant cellular alert even offline from WhatsApp
      for (const phone of ownerPhones) {
        try {
          const smsItem = enqueueOutboxMessage({
            channel: 'SMS',
            recipient: phone,
            subject: `AVALON TAHADHARI YA HACKING (${statusTag})`,
            body: smsBody,
            relatedEntityType: 'SYSTEM_SECURITY',
            relatedEntityId: incident.id,
            messageKind: 'SECURITY_ALERT',
            branchId: branchId || 'ALL',
            createdByUserId: 'system-security-shield',
            createdByName: 'AVALON Anti-Hack Shield',
          });
          const smsResult = await dispatchOutboxItem(smsItem);
          if (smsResult.status === 'SENT' || smsResult.status === 'QUEUED') {
            smsSentAny = true;
          }
        } catch {
          // Keep trying WhatsApp
        }

        try {
          const waItem = enqueueOutboxMessage({
            channel: 'WHATSAPP',
            recipient: phone,
            subject: `AVALON TAHADHARI YA USALAMA (${statusTag})`,
            body: smsBody,
            relatedEntityType: 'SYSTEM_SECURITY',
            relatedEntityId: incident.id,
            messageKind: 'SECURITY_ALERT',
            branchId: branchId || 'ALL',
            createdByUserId: 'system-security-shield',
            createdByName: 'AVALON Anti-Hack Shield',
          });
          const waResult = await dispatchOutboxItem(waItem);
          if (waResult.status === 'SENT') {
            waSentAny = true;
          }
        } catch {
          // Continue
        }
      }

      const updated = updateSecurityIncidentStatus(incident.id, {
        smsSent: smsSentAny,
        whatsappSent: waSentAny,
        autoLocked,
        severity: effectiveSeverity,
      });
      if (updated) incident = updated;
    }
  }

  return incident;
}

// ============================================================================
// EXPRESS ANTI-HACKING FIREWALL & INTRUSION MONITOR MIDDLEWARE
// ============================================================================

export function createSecurityHardeningMiddleware(): express.RequestHandler {
  return (req, res, next) => {
    // 1. Safe HTTP defense headers (keep X-Frame-Options: SAMEORIGIN from server.ts for AI Studio preview iframe)
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-XSS-Protection', '0');

    const rawUrl = String(req.originalUrl || req.url || '');
    const cleanPath = String(req.path || '/');
    const ip = resolveClientIp(req);

    // 2. Scanner & Path Traversal blocker
    if (SCANNER_PATH_RE.test(cleanPath) || PATH_TRAVERSAL_RE.test(rawUrl)) {
      void triggerSecurityAlert({
        incidentType: 'INJECTION_OR_SCANNER_PROBE',
        severity: 'CRITICAL',
        blocked: true,
        req,
        ipAddress: ip,
        route: cleanPath,
        method: req.method,
        summary: `Blocked automated vulnerability scanner / path traversal probe (${req.method} ${cleanPath})`,
      });
      res.status(403).json({
        error: 'Security Shield: Forbidden request path.',
      });
      return;
    }

    // Only apply API rate limits + body/query inspection to /api/* routes
    if (!cleanPath.startsWith('/api/')) {
      next();
      return;
    }

    // 3. Tiered sliding-window rate limiter on /api/*
    let bucketKey = `api:${ip}`;
    let maxHits = 420;
    const windowMs = 60_000;
    if (cleanPath.startsWith('/api/auth/')) {
      bucketKey = `auth:${ip}`;
      maxHits = 90;
    } else if (cleanPath.startsWith('/api/public/')) {
      bucketKey = `pub:${ip}`;
      maxHits = 150;
    }

    const rateRes = checkSlidingLimit(apiRateBuckets, bucketKey, maxHits, windowMs);
    if (!rateRes.allowed) {
      res.setHeader('Retry-After', String(rateRes.retryAfterSeconds));
      const floodKey = `flood:${bucketKey}`;
      const lastFloodAt = alertCooldownMap.get(floodKey) || 0;
      const nowFlood = Date.now();
      if (nowFlood - lastFloodAt >= ALERT_COOLDOWN_MS) {
        alertCooldownMap.set(floodKey, nowFlood);
        void triggerSecurityAlert({
          incidentType: 'RATE_LIMIT_FLOOD',
          severity: 'CRITICAL',
          blocked: true,
          req,
          ipAddress: ip,
          route: cleanPath,
          method: req.method,
          summary: `Blocked API flood (${rateRes.count} req/min) from IP ${ip} targeting ${cleanPath}`,
        });
      }
      res.status(429).json({
        error: 'Maombi mengi kupita kiasi kwa muda mfupi. Tafadhali subiri kidogo.',
        retryAfterSeconds: rateRes.retryAfterSeconds,
      });
      return;
    }

    // 4. Inspect query & body for SQLi / XSS / Prototype Pollution before sanitizing keys
    const queryHit = inspectObjectForAttacks(req.query, 0, 'query');
    if (queryHit) {
      void triggerSecurityAlert({
        incidentType: 'INJECTION_OR_SCANNER_PROBE',
        severity: 'CRITICAL',
        blocked: true,
        req,
        ipAddress: ip,
        route: cleanPath,
        method: req.method,
        summary: `Blocked malicious ${queryHit.hit} payload in query (${queryHit.field})`,
        details: { signature: queryHit.hit, field: queryHit.field },
      });
      res.status(400).json({
        error: 'Security Shield: Dangerous input pattern blocked.',
      });
      return;
    }

    if (req.body && typeof req.body === 'object') {
      const bodyHit = inspectObjectForAttacks(req.body, 0, 'body');
      stripUnsafePrototypeKeys(req.body);
      if (bodyHit) {
        void triggerSecurityAlert({
          incidentType: 'INJECTION_OR_SCANNER_PROBE',
          severity: 'CRITICAL',
          blocked: true,
          req,
          ipAddress: ip,
          route: cleanPath,
          method: req.method,
          summary: `Blocked malicious ${bodyHit.hit} payload in request body (${bodyHit.field})`,
          details: { signature: bodyHit.hit, field: bodyHit.field },
        });
        res.status(400).json({
          error: 'Security Shield: Dangerous input pattern blocked.',
        });
        return;
      }
    }

    next();
  };
}

const SENSITIVE_ADMIN_PREFIXES = [
  '/api/admin/',
  '/api/auth/unlock-account',
  '/api/business/employees',
  '/api/messages/settings',
  '/api/messages/rotate-bridge-token',
  '/api/messages/device-bridge-token',
  '/api/hotspot/security',
  '/api/backups',
  '/api/owner/',
];

const BRIDGE_TOKEN_PREFIXES = [
  '/api/public/payments/sms-bridge',
  '/api/public/payments/wakala-bridge',
  '/api/messages/device-pull',
  '/api/messages/device-ack',
];

export function createAuthenticatedIntrusionMonitor(): express.RequestHandler {
  return (req, res, next) => {
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }

    res.on('finish', () => {
      try {
        if (res.locals.securityAlertRecorded) return;
        const authedReq = req as AuthedRequest;
        const actor = authedReq.authUser;
        const ip = resolveClientIp(req);
        const path = String(req.path || '');

        // Track repeated invalid bridge token probes (payment SMS spoofing / SIM hijacking)
        if (
          res.statusCode === 401 &&
          BRIDGE_TOKEN_PREFIXES.some((prefix) => path.startsWith(prefix))
        ) {
          const hit = checkSlidingLimit(bridgeAuthFailBuckets, `bridge:${ip}`, 3, 5 * 60_000);
          if (!hit.allowed || hit.count >= 2) {
            void triggerSecurityAlert({
              incidentType: 'UNREGISTERED_BRIDGE_ATTEMPT',
              severity: 'CRITICAL',
              blocked: true,
              req,
              ipAddress: ip,
              route: path,
              method: req.method,
              summary: `Invalid SMS/SIM Bridge token attempt (${hit.count}x in 5m) from IP ${ip} on ${path}`,
            });
          }
          return;
        }

        // Track authenticated non-Owner staff attempting restricted actions (403 Forbidden)
        if (res.statusCode === 403 && actor && actor.role !== 'OWNER') {
          const isHighRiskRoute =
            req.method === 'DELETE' ||
            SENSITIVE_ADMIN_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
            path.includes('/refund') ||
            path.includes('/bulk-delete') ||
            path.includes('/reverse');

          const probeCount = checkSlidingLimit(
            forbiddenProbeBuckets,
            `403:${actor.id}`,
            1,
            5 * 60_000
          ).count;

          if (isHighRiskRoute || probeCount >= 3) {
            void triggerSecurityAlert({
              incidentType: 'UNAUTHORIZED_ENDPOINT_PROBE',
              severity: isHighRiskRoute || probeCount >= 4 ? 'CRITICAL' : 'WARNING',
              blocked: true,
              actor,
              req,
              ipAddress: ip,
              route: path,
              method: req.method,
              evaluateAutoLock: true,
              summary: `${actor.name} (${actor.role}) blocked with 403 attempting ${req.method} ${path} (probe #${probeCount})`,
            });
          }
        }
      } catch {
        // Never throw from response finish listener
      }
    });

    next();
  };
}
