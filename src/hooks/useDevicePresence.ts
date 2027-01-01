import { useCallback, useEffect, useRef, useState } from 'react';
import type { SecurityIncidentRecord } from '../hotspotAndMessagingTypes.ts';
import type { DeviceAlarmRecord } from '../presenceTypes.ts';
import type { UserAccount } from '../types.ts';

export type GpsPermissionStatus =
  | 'UNKNOWN'
  | 'GRANTED'
  | 'PROMPT'
  | 'DENIED'
  | 'UNAVAILABLE';

export type PushAlarmStatus = 'UNSUPPORTED' | 'PROMPT' | 'SUBSCRIBED' | 'DENIED';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export interface GpsCoordsSnapshot {
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps?: number | null;
  headingDeg?: number | null;
  updatedAt: string;
}

interface UseDevicePresenceOptions {
  user: UserAccount | null;
  authToken: string | null;
  isOffline: boolean;
  appRoute: string;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
}

const RECONNECT_DELAYS_MS = [1500, 3000, 6000, 12000, 20000];
const HEARTBEAT_INTERVAL_MS = 90_000;
const GPS_REFRESH_INTERVAL_MS = 300_000;

let sharedAudioCtx: AudioContext | null = null;

export function getOrCreateSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtor();
  }
  return sharedAudioCtx;
}

export function unlockSharedAudioContext(): void {
  const ctx = getOrCreateSharedAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {
      // Autoplay policies may still block until next gesture
    });
  }
}

export function playAlarmPulse(ctx: AudioContext, highTone: boolean): void {
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    const f1 = highTone ? 1174.66 : 880;
    const f2 = highTone ? 880 : 659.25;
    osc.type = 'sawtooth';
    osc2.type = 'triangle';
    osc.frequency.setValueAtTime(f1, now);
    osc2.frequency.setValueAtTime(f2, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.24, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.34);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);

    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.46);
    osc2.stop(now + 0.46);
  } catch {
    // Ignore transient audio scheduling issues
  }
}

export function playNewOrderChime(): void {
  try {
    const ctx = getOrCreateSharedAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Autoplay restriction
      });
    }
    const now = ctx.currentTime;
    const notes = [880, 1174.66];
    notes.forEach((freq, i) => {
      const start = now + i * 0.14;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  } catch {
    // Ignore transient audio errors
  }
}

function buildPresenceWsUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/presence/ws`;
}

export function useDevicePresence({
  user,
  authToken,
  isOffline,
  appRoute,
  authFetch,
}: UseDevicePresenceOptions) {
  const [isRealtimeConnected, setIsRealtimeConnected] = useState(false);
  const [activeAlarms, setActiveAlarms] = useState<DeviceAlarmRecord[]>([]);
  const [gpsStatus, setGpsStatus] = useState<GpsPermissionStatus>(() =>
    typeof navigator !== 'undefined' && 'geolocation' in navigator
      ? 'UNKNOWN'
      : 'UNAVAILABLE'
  );
  const [lastCoords, setLastCoords] = useState<GpsCoordsSnapshot | null>(null);
  const [lastLocationError, setLastLocationError] = useState<string | null>(null);
  const [lastPresenceEventAt, setLastPresenceEventAt] = useState<number>(0);
  const [latestSecurityAlert, setLatestSecurityAlert] = useState<SecurityIncidentRecord | null>(null);
  const [securityAlertVersion, setSecurityAlertVersion] = useState<number>(0);
  const [pushStatus, setPushStatus] = useState<PushAlarmStatus>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'UNSUPPORTED';
    }
    if (Notification.permission === 'denied') return 'DENIED';
    return 'PROMPT';
  });

  const wsRef = useRef<WebSocket | null>(null);
  const appRouteRef = useRef(appRoute);
  const lastCoordsRef = useRef<GpsCoordsSnapshot | null>(null);
  const authTokenRef = useRef(authToken);
  const ackedIdsRef = useRef<Set<string>>(new Set());

  appRouteRef.current = appRoute;
  lastCoordsRef.current = lastCoords;
  authTokenRef.current = authToken;

  // Unlock AudioContext on first user interaction globally so incoming alarms ring loudly
  useEffect(() => {
    const unlock = () => unlockSharedAudioContext();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchstart', unlock);
    };
  }, []);

  const mergeActiveAlarms = useCallback((incoming: DeviceAlarmRecord[]) => {
    const nowMs = Date.now();
    const valid = incoming.filter(
      (a) =>
        a.status === 'RINGING' &&
        a.expiresAt > nowMs &&
        !ackedIdsRef.current.has(a.id)
    );
    setActiveAlarms((prev) => {
      const byId = new Map<string, DeviceAlarmRecord>();
      for (const a of prev) {
        if (a.status === 'RINGING' && a.expiresAt > nowMs && !ackedIdsRef.current.has(a.id)) {
          byId.set(a.id, a);
        }
      }
      for (const a of valid) {
        byId.set(a.id, a);
      }
      return Array.from(byId.values()).sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
      );
    });
  }, []);

  const showOsAlarmNotification = useCallback((alarm: DeviceAlarmRecord) => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }
    const title = `🚨 AVALON ALARM — ${alarm.senderName}`;
    const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
      body: `[AVALON ALARM] ${alarm.message}`,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `avalon-alarm-${alarm.id}`,
      requireInteraction: true,
      renotify: true,
      vibrate: [600, 200, 600, 200, 800],
      data: { alarmId: alarm.id, url: '/' },
    };
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (reg) {
            return reg.showNotification(title, options);
          }
          new Notification(title, options);
          return undefined;
        })
        .catch(() => {
          try {
            new Notification(title, options);
          } catch {
            // Ignore notification restriction
          }
        });
      return;
    }
    try {
      new Notification(title, options);
    } catch {
      // Ignore notification errors
    }
  }, []);

  const addSingleAlarm = useCallback(
    (alarm: DeviceAlarmRecord) => {
      if (alarm.status !== 'RINGING' || alarm.expiresAt <= Date.now()) return;
      if (ackedIdsRef.current.has(alarm.id)) return;
      setActiveAlarms((prev) => {
        if (prev.some((x) => x.id === alarm.id)) return prev;
        return [alarm, ...prev];
      });

      if (typeof document !== 'undefined' && document.hidden) {
        showOsAlarmNotification(alarm);
      }
    },
    [showOsAlarmNotification]
  );

  const removeAlarmById = useCallback((alarmId: string) => {
    setActiveAlarms((prev) => prev.filter((a) => a.id !== alarmId));
  }, []);

  const sendHeartbeat = useCallback(
    async (coordsOverride?: GpsCoordsSnapshot | null) => {
      if (!user || isOffline) return;
      const coords = coordsOverride ?? lastCoordsRef.current;
      const payload = {
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
        accuracyM: coords?.accuracyM ?? null,
        speedMps: coords?.speedMps ?? null,
        headingDeg: coords?.headingDeg ?? null,
        locationSource: coords ? 'GPS' : 'BRANCH',
        appRoute: appRouteRef.current || null,
      };
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'heartbeat', ...payload }));
          return;
        } catch {
          // Fall through to HTTP heartbeat
        }
      }
      try {
        const res = await authFetch('/api/presence/heartbeat', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const data = (await res.json()) as { activeAlarms?: DeviceAlarmRecord[] };
          if (Array.isArray(data.activeAlarms)) {
            mergeActiveAlarms(data.activeAlarms);
          }
        }
      } catch {
        // Transient network issue; next tick retries
      }
    },
    [user, isOffline, authFetch, mergeActiveAlarms]
  );

  const applyPositionSample = useCallback(
    (pos: GeolocationPosition, forceUpdate = false): GpsCoordsSnapshot => {
      const incomingAcc = Number.isFinite(pos.coords.accuracy)
        ? Math.round(pos.coords.accuracy)
        : null;
      const snap: GpsCoordsSnapshot = {
        lat: Number(pos.coords.latitude.toFixed(6)),
        lng: Number(pos.coords.longitude.toFixed(6)),
        accuracyM: incomingAcc,
        speedMps:
          typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed >= 0
            ? Number(pos.coords.speed.toFixed(2))
            : null,
        headingDeg:
          typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
            ? Number((((pos.coords.heading % 360) + 360) % 360).toFixed(1))
            : null,
        updatedAt: new Date().toISOString(),
      };
      const prev = lastCoordsRef.current;
      // Reject noisy low-accuracy jumps if we recently got a much sharper fix
      const ageMs = prev ? Date.now() - Date.parse(prev.updatedAt) : Infinity;
      const isMuchWorse =
        !forceUpdate &&
        prev &&
        prev.accuracyM !== null &&
        incomingAcc !== null &&
        ageMs < 45_000 &&
        incomingAcc > Math.max(80, prev.accuracyM * 3);
      if (isMuchWorse) {
        return prev;
      }
      setGpsStatus('GRANTED');
      setLastCoords(snap);
      lastCoordsRef.current = snap;
      setLastLocationError(null);
      void sendHeartbeat(snap);
      return snap;
    },
    [sendHeartbeat]
  );

  const readGpsOnce = useCallback(
    (interactive: boolean): Promise<{ ok: boolean; coords?: GpsCoordsSnapshot; error?: string }> => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setGpsStatus('UNAVAILABLE');
        setLastLocationError('Kifaa hiki hakina huduma ya GPS.');
        return Promise.resolve({ ok: false, error: 'GPS unavailable' });
      }
      return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const snap = applyPositionSample(pos, interactive);
            resolve({ ok: true, coords: snap });
          },
          (err) => {
            if (err.code === err.PERMISSION_DENIED) {
              setGpsStatus('DENIED');
              setLastLocationError(
                'Ruhusa ya GPS imekataliwa. Washa Location kwenye browser/simu yako.'
              );
            } else if (interactive) {
              setLastLocationError(
                'Imeshindwa kupata GPS kwa sasa. Jaribu tena mahali penye mtandao mzuri.'
              );
            }
            resolve({ ok: false, error: err.message });
          },
          {
            enableHighAccuracy: true,
            timeout: 12000,
            maximumAge: interactive ? 0 : 60000,
          }
        );
      });
    },
    [applyPositionSample]
  );

  // High-precision multi-sample lock (ideal for calibrating Wi-Fi routers & shops)
  const captureHighPrecisionSample = useCallback(
    (
      maxWaitMs = 7000
    ): Promise<{ ok: boolean; coords?: GpsCoordsSnapshot; samples?: number; error?: string }> => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setGpsStatus('UNAVAILABLE');
        return Promise.resolve({ ok: false, error: 'GPS unavailable' });
      }
      return new Promise((resolve) => {
        let best: GeolocationPosition | null = null;
        let samples = 0;
        let settled = false;
        let watchId: number | null = null;

        const finish = (error?: string) => {
          if (settled) return;
          settled = true;
          if (watchId !== null) {
            navigator.geolocation.clearWatch(watchId);
            watchId = null;
          }
          window.clearTimeout(timer);
          if (best) {
            const snap = applyPositionSample(best, true);
            resolve({ ok: true, coords: snap, samples });
          } else {
            resolve({ ok: false, error: error || 'No GPS fix acquired' });
          }
        };

        const timer = window.setTimeout(() => finish('Timeout waiting for GPS lock'), maxWaitMs);

        try {
          watchId = navigator.geolocation.watchPosition(
            (pos) => {
              samples += 1;
              if (
                !best ||
                (Number.isFinite(pos.coords.accuracy) &&
                  pos.coords.accuracy < (best.coords.accuracy || Infinity))
              ) {
                best = pos;
              }
              // Early exit once we get a razor-sharp <= 8m lock after at least 2 samples
              if (samples >= 2 && Number.isFinite(pos.coords.accuracy) && pos.coords.accuracy <= 8) {
                finish();
              }
            },
            (err) => {
              if (err.code === err.PERMISSION_DENIED) {
                setGpsStatus('DENIED');
                finish('Permission denied');
              }
            },
            {
              enableHighAccuracy: true,
              timeout: maxWaitMs,
              maximumAge: 0,
            }
          );
        } catch (err) {
          finish(err instanceof Error ? err.message : 'GPS error');
        }
      });
    },
    [applyPositionSample]
  );

  const requestLocationShare = useCallback(async () => {
    unlockSharedAudioContext();
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission().catch(() => {});
    }
    return readGpsOnce(true);
  }, [readGpsOnce]);

  // Monitor geolocation permission state and run continuous watchPosition when granted
  useEffect(() => {
    if (!user || isOffline) return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('UNAVAILABLE');
      return;
    }

    let cancelled = false;
    let permObj: PermissionStatus | null = null;
    let watchId: number | null = null;

    const startWatch = () => {
      if (watchId !== null || cancelled) return;
      try {
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (!cancelled) applyPositionSample(pos, false);
          },
          (err) => {
            if (err.code === err.PERMISSION_DENIED && !cancelled) {
              setGpsStatus('DENIED');
              if (watchId !== null) {
                navigator.geolocation.clearWatch(watchId);
                watchId = null;
              }
            }
          },
          {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 10000,
          }
        );
      } catch {
        // Fallback to periodic getCurrentPosition below
      }
    };

    const onPermChange = () => {
      if (!permObj || cancelled) return;
      if (permObj.state === 'granted') {
        setGpsStatus('GRANTED');
        void readGpsOnce(false);
        startWatch();
      } else if (permObj.state === 'denied') {
        setGpsStatus('DENIED');
        if (watchId !== null) {
          navigator.geolocation.clearWatch(watchId);
          watchId = null;
        }
      } else {
        setGpsStatus('PROMPT');
      }
    };

    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((status) => {
          if (cancelled) return;
          permObj = status;
          onPermChange();
          status.addEventListener?.('change', onPermChange);
        })
        .catch(() => {
          // Permissions API not fully supported; stay UNKNOWN until user clicks
        });
    }

    const gpsTimer = window.setInterval(() => {
      if (lastCoordsRef.current) {
        void readGpsOnce(false);
      }
    }, GPS_REFRESH_INTERVAL_MS);

    return () => {
      cancelled = true;
      permObj?.removeEventListener?.('change', onPermChange);
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
      }
      window.clearInterval(gpsTimer);
    };
  }, [user, isOffline, readGpsOnce, applyPositionSample]);

  // Clear state when signed out
  useEffect(() => {
    if (!user) {
      setActiveAlarms([]);
      setIsRealtimeConnected(false);
      ackedIdsRef.current.clear();
    }
  }, [user]);

  // Main WebSocket connection + auto-reconnect + heartbeat loop
  useEffect(() => {
    if (!user || isOffline) {
      setIsRealtimeConnected(false);
      return;
    }
    const wsUrl = buildPresenceWsUrl();
    if (!wsUrl) return;

    let disposed = false;
    let attempt = 0;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (disposed) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;

      ws.addEventListener('open', () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        if (authTokenRef.current) {
          try {
            ws.send(JSON.stringify({ type: 'auth', token: authTokenRef.current }));
          } catch {
            // Wait for reconnect
          }
        }
      });

      ws.addEventListener('message', (ev) => {
        let msg: Record<string, unknown> | null = null;
        try {
          const parsed = JSON.parse(String(ev.data));
          if (parsed && typeof parsed === 'object') msg = parsed as Record<string, unknown>;
        } catch {
          return;
        }
        if (!msg) return;
        const type = typeof msg.type === 'string' ? msg.type : '';

        if (type === 'init') {
          setIsRealtimeConnected(true);
          if (Array.isArray(msg.activeAlarms)) {
            mergeActiveAlarms(msg.activeAlarms as DeviceAlarmRecord[]);
          }
          void sendHeartbeat();
          return;
        }

        if (type === 'alarm:ring' && msg.alarm && typeof msg.alarm === 'object') {
          addSingleAlarm(msg.alarm as DeviceAlarmRecord);
          setLastPresenceEventAt(Date.now());
          return;
        }

        if (type === 'alarm:acked' && msg.alarm && typeof msg.alarm === 'object') {
          const alarm = msg.alarm as DeviceAlarmRecord;
          ackedIdsRef.current.add(alarm.id);
          removeAlarmById(alarm.id);
          setLastPresenceEventAt(Date.now());
          return;
        }

        if (type === 'alarm:cancelled' && msg.alarm && typeof msg.alarm === 'object') {
          const alarm = msg.alarm as DeviceAlarmRecord;
          ackedIdsRef.current.add(alarm.id);
          removeAlarmById(alarm.id);
          setLastPresenceEventAt(Date.now());
          return;
        }

        if (type === 'presence:changed' || type === 'alarm:updated') {
          setLastPresenceEventAt(Date.now());
          return;
        }

        if (type === 'security:intrusion' && msg.incident && typeof msg.incident === 'object') {
          const incident = msg.incident as SecurityIncidentRecord;
          setLatestSecurityAlert(incident);
          setSecurityAlertVersion((v) => v + 1);
          setLastPresenceEventAt(Date.now());
          unlockSharedAudioContext();
          const ctx = getOrCreateSharedAudioContext();
          if (ctx) {
            playAlarmPulse(ctx, true);
            window.setTimeout(() => playAlarmPulse(ctx, false), 420);
          }
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && typeof document !== 'undefined' && document.hidden) {
            try {
              new Notification('🛡️ AVALON TAHADHARI YA HACKING', {
                body: incident.summary,
                icon: '/pwa-192x192.png',
                tag: `avalon-sec-${incident.id}`,
                requireInteraction: true,
              });
            } catch {
              // Ignore
            }
          }
        }
      });

      ws.addEventListener('close', (ev) => {
        if (wsRef.current === ws) wsRef.current = null;
        setIsRealtimeConnected(false);
        if (disposed) return;
        if (ev.code === 4401) {
          // Auth revoked/expired; let standard auth hydration handle sign-out
          return;
        }
        scheduleReconnect();
      });

      ws.addEventListener('error', () => {
        // Close event handles cleanup & retry
      });
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      const delay = RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
      attempt += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    connect();
    // Immediate HTTP heartbeat in parallel so presence updates right on sign-in
    void sendHeartbeat();

    const hbTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void sendHeartbeat();
      }
    }, HEARTBEAT_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void sendHeartbeat();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      window.clearInterval(hbTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          ws.close(1000, 'Component unmount');
        } catch {
          // Ignore
        }
      }
    };
  }, [
    user,
    isOffline,
    mergeActiveAlarms,
    addSingleAlarm,
    removeAlarmById,
    sendHeartbeat,
  ]);

  // Push route change immediately on navigation
  useEffect(() => {
    if (!user || isOffline) return;
    void sendHeartbeat();
  }, [appRoute, user, isOffline, sendHeartbeat]);

  const ackAlarm = useCallback(
    async (alarmId: string) => {
      ackedIdsRef.current.add(alarmId);
      removeAlarmById(alarmId);

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'ack_alarm', alarmId }));
        } catch {
          // Still persist via REST below
        }
      }
      try {
        await authFetch(`/api/alarms/${encodeURIComponent(alarmId)}/ack`, {
          method: 'POST',
        });
      } catch {
        // Already acknowledged over WS if connected
      }
    },
    [authFetch, removeAlarmById]
  );

  const syncWebPushSubscription = useCallback(
    async (interactive: boolean): Promise<{ ok: boolean; status: PushAlarmStatus }> => {
      if (typeof window === 'undefined' || !('Notification' in window)) {
        setPushStatus('UNSUPPORTED');
        return { ok: false, status: 'UNSUPPORTED' };
      }

      let perm = Notification.permission;
      if (perm === 'default' && interactive) {
        try {
          perm = await Notification.requestPermission();
        } catch {
          perm = Notification.permission;
        }
      }

      if (perm === 'denied') {
        setPushStatus('DENIED');
        return { ok: false, status: 'DENIED' };
      }
      if (perm !== 'granted') {
        setPushStatus('PROMPT');
        return { ok: false, status: 'PROMPT' };
      }

      if (!user || isOffline) {
        return { ok: true, status: 'SUBSCRIBED' };
      }

      // Subscribe PushManager when an active Service Worker registration exists (PWA / production)
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg && reg.pushManager) {
            let sub = await reg.pushManager.getSubscription();
            if (!sub) {
              const keyRes = await authFetch('/api/push/vapid-public-key');
              if (keyRes.ok) {
                const { publicKey } = (await keyRes.json()) as { publicKey?: string };
                if (publicKey) {
                  sub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
                  });
                }
              }
            }
            if (sub) {
              await authFetch('/api/push/subscribe', {
                method: 'POST',
                body: JSON.stringify({ subscription: sub.toJSON() }),
              });
              setPushStatus('SUBSCRIBED');
              return { ok: true, status: 'SUBSCRIBED' };
            }
          }
        } catch {
          // Even if PushManager isn't active (e.g. dev mode without SW), browser Notification permission is granted
        }
      }

      setPushStatus('SUBSCRIBED');
      return { ok: true, status: 'SUBSCRIBED' };
    },
    [user, isOffline, authFetch]
  );

  // Sync existing granted push subscription on login + listen for SW notification clicks
  useEffect(() => {
    if (!user || isOffline) return;
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      void syncWebPushSubscription(false);
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const onSwMsg = (ev: MessageEvent) => {
        const msg = ev.data as { type?: string } | null;
        if (msg?.type === 'AVALON_ALARM_NOTIFICATION_CLICK') {
          void authFetch('/api/alarms/active')
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { alarms?: DeviceAlarmRecord[] } | null) => {
              if (d && Array.isArray(d.alarms)) {
                mergeActiveAlarms(d.alarms);
              }
            })
            .catch(() => {});
        }
      };
      navigator.serviceWorker.addEventListener('message', onSwMsg);
      return () => {
        navigator.serviceWorker.removeEventListener('message', onSwMsg);
      };
    }
    return undefined;
  }, [user, isOffline, syncWebPushSubscription, authFetch, mergeActiveAlarms]);

  const enableBackgroundAlarms = useCallback(async () => {
    unlockSharedAudioContext();
    return syncWebPushSubscription(true);
  }, [syncWebPushSubscription]);

  const testAlarmSound = useCallback(() => {
    unlockSharedAudioContext();
    const ctx = getOrCreateSharedAudioContext();
    if (ctx) {
      playAlarmPulse(ctx, true);
      window.setTimeout(() => playAlarmPulse(ctx, false), 460);
      window.setTimeout(() => playAlarmPulse(ctx, true), 920);
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([250, 120, 250]);
      } catch {
        // Ignore unsupported vibration
      }
    }
  }, []);

  const dismissSecurityAlert = useCallback(() => {
    setLatestSecurityAlert(null);
  }, []);

  return {
    isRealtimeConnected,
    activeAlarms,
    gpsStatus,
    pushStatus,
    lastCoords,
    lastLocationError,
    lastPresenceEventAt,
    latestSecurityAlert,
    securityAlertVersion,
    dismissSecurityAlert,
    requestLocationShare,
    enableBackgroundAlarms,
    captureHighPrecisionSample,
    ackAlarm,
    testAlarmSound,
  };
}
