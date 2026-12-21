import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  BellRing,
  Building2,
  Crosshair,
  ExternalLink,
  Layers,
  MapPin,
  Navigation,
  Plus,
  Radio,
  RefreshCw,
  Route,
  Trash2,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import type { GpsCoordsSnapshot, GpsPermissionStatus } from '../hooks/useDevicePresence.ts';
import { useLanguage } from '../i18n.tsx';
import type {
  GpsAnchorRecord,
  GpsAnchorType,
  GpsOverviewResponse,
  GpsStaffLiveItem,
  GpsWaypointRecord,
} from '../presenceTypes.ts';
import type { UserAccount } from '../types.ts';
import { formatDateTime } from '../utils/formatters.ts';
import { loadUiSubState, saveUiSubState } from '../utils/storage.ts';

type MapLayerMode = 'STREET' | 'SATELLITE' | 'DARK';
type SideTab = 'STAFF' | 'ROUTERS' | 'BRANCHES' | 'ZONES';

interface GpsCommandCenterViewProps {
  user: UserAccount;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  isRealtimeConnected: boolean;
  gpsStatus: GpsPermissionStatus;
  lastCoords: GpsCoordsSnapshot | null;
  lastPresenceEventAt: number;
  onRequestGps: () => Promise<{ ok: boolean; coords?: GpsCoordsSnapshot; error?: string }>;
  onCaptureHighPrecision: (
    maxWaitMs?: number
  ) => Promise<{ ok: boolean; coords?: GpsCoordsSnapshot; samples?: number; error?: string }>;
}

const DEFAULT_CENTER: [number, number] = [-6.7924, 39.2083]; // Dar es Salaam default overview

const TILE_LAYERS: Record<
  MapLayerMode,
  { url: string; attribution: string; maxZoom: number }
> = {
  STREET: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  },
  SATELLITE: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
    maxZoom: 19,
  },
  DARK: {
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  },
};

function formatDistance(meters: number | null): string {
  if (meters === null || !Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

function buildPopupEl(title: string, lines: string[], mapsUrl?: string | null): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'text-xs leading-snug min-w-[170px]';
  const h = document.createElement('div');
  h.className = 'font-bold text-slate-900 mb-1';
  h.textContent = title;
  wrap.appendChild(h);
  for (const line of lines) {
    const p = document.createElement('div');
    p.className = 'text-slate-600';
    p.textContent = line;
    wrap.appendChild(p);
  }
  if (mapsUrl) {
    const a = document.createElement('a');
    a.href = mapsUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'inline-block mt-1.5 font-bold text-blue-700 underline';
    a.textContent = 'Google Maps ↗';
    wrap.appendChild(a);
  }
  return wrap;
}

function createPinIcon(opts: {
  bg: string;
  ring?: string;
  text: string;
  pulse?: boolean;
  shape?: 'circle' | 'rounded';
}): L.DivIcon {
  const el = document.createElement('div');
  el.style.position = 'relative';
  el.style.width = '34px';
  el.style.height = '34px';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';

  if (opts.pulse && opts.ring) {
    const halo = document.createElement('span');
    halo.style.position = 'absolute';
    halo.style.inset = '-4px';
    halo.style.borderRadius = '9999px';
    halo.style.border = `2px solid ${opts.ring}`;
    halo.style.opacity = '0.75';
    halo.className = 'animate-ping';
    el.appendChild(halo);
  }

  const badge = document.createElement('div');
  badge.style.width = '32px';
  badge.style.height = '32px';
  badge.style.borderRadius = opts.shape === 'rounded' ? '10px' : '9999px';
  badge.style.background = opts.bg;
  badge.style.border = '2.5px solid #ffffff';
  badge.style.boxShadow = '0 4px 12px rgba(15, 23, 42, 0.35)';
  badge.style.color = '#ffffff';
  badge.style.fontSize = '11px';
  badge.style.fontWeight = '800';
  badge.style.display = 'flex';
  badge.style.alignItems = 'center';
  badge.style.justifyContent = 'center';
  badge.textContent = opts.text;
  el.appendChild(badge);

  return L.divIcon({
    html: el,
    className: 'avalon-gps-marker',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18],
  });
}

export const GpsCommandCenterView: React.FC<GpsCommandCenterViewProps> = ({
  user,
  authFetch,
  isRealtimeConnected,
  gpsStatus,
  lastCoords,
  lastPresenceEventAt,
  onRequestGps,
  onCaptureHighPrecision,
}) => {
  const { t } = useLanguage();
  const isOwner = user.role === 'OWNER';

  const gpsUiKey = `gps_ui:${user.id}`;
  const [overview, setOverview] = useState<GpsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [layerMode, setLayerMode] = useState<MapLayerMode>(() => {
    const saved = loadUiSubState<{ layerMode?: MapLayerMode }>(gpsUiKey, {});
    return saved.layerMode === 'STREET' || saved.layerMode === 'DARK'
      ? saved.layerMode
      : 'SATELLITE';
  });
  const [sideTab, setSideTab] = useState<SideTab>(() => {
    const saved = loadUiSubState<{ sideTab?: SideTab }>(gpsUiKey, {});
    return saved.sideTab === 'ROUTERS' ||
      saved.sideTab === 'BRANCHES' ||
      saved.sideTab === 'ZONES'
      ? saved.sideTab
      : 'STAFF';
  });
  useEffect(() => {
    saveUiSubState(gpsUiKey, { layerMode, sideTab });
  }, [gpsUiKey, layerMode, sideTab]);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Trail state
  const [trailUserId, setTrailUserId] = useState<string | null>(null);
  const [trailPoints, setTrailPoints] = useState<GpsWaypointRecord[]>([]);
  const [trailDistanceM, setTrailDistanceM] = useState<number>(0);

  // Pin / calibration editor (Owner)
  const [pickOnMapMode, setPickOnMapMode] = useState(false);
  const [anchorForm, setAnchorForm] = useState<{
    id?: string | null;
    entityType: GpsAnchorType;
    entityId?: string | null;
    name: string;
    lat: string;
    lng: string;
    geofenceRadiusM: string;
    coverageRadiusM: string;
    notes: string;
  } | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [savingAnchor, setSavingAnchor] = useState(false);

  // Quick alarm state (Owner)
  const [alarmTarget, setAlarmTarget] = useState<GpsStaffLiveItem | null>(null);
  const [alarmMessage, setAlarmMessage] = useState('');
  const [alarmSendSms, setAlarmSendSms] = useState(true);
  const [sendingAlarm, setSendingAlarm] = useState(false);

  // Leaflet refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlaysRef = useRef<L.LayerGroup | null>(null);
  const trailLayerRef = useRef<L.LayerGroup | null>(null);
  const draftMarkerRef = useRef<L.Marker | null>(null);
  const fittedOnceRef = useRef(false);
  const pickOnMapRef = useRef(false);
  pickOnMapRef.current = pickOnMapMode;

  const loadOverview = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await authFetch('/api/gps/overview');
      if (res.ok) {
        const data = (await res.json()) as GpsOverviewResponse;
        setOverview(data);
      }
    } catch {
      // Transient fetch error
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  useEffect(() => {
    if (lastPresenceEventAt > 0) {
      void loadOverview(true);
    }
  }, [lastPresenceEventAt, loadOverview]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadOverview(true);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [loadOverview]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = lastCoords
      ? [lastCoords.lat, lastCoords.lng]
      : DEFAULT_CENTER;

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: lastCoords ? 16 : 12,
      zoomControl: true,
    });

    const cfg = TILE_LAYERS.SATELLITE;
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);

    overlaysRef.current = L.layerGroup().addTo(map);
    trailLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', (ev: L.LeafletMouseEvent) => {
      if (!pickOnMapRef.current) return;
      const lat = Number(ev.latlng.lat.toFixed(6));
      const lng = Number(ev.latlng.lng.toFixed(6));
      setAnchorForm((prev) =>
        prev
          ? { ...prev, lat: String(lat), lng: String(lng) }
          : {
              entityType: 'ZONE',
              name: '',
              lat: String(lat),
              lng: String(lng),
              geofenceRadiusM: '100',
              coverageRadiusM: '120',
              notes: '',
            }
      );
      setPickOnMapMode(false);
    });

    mapRef.current = map;

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 250);
    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      overlaysRef.current = null;
      trailLayerRef.current = null;
      draftMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch tile layer when layerMode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = TILE_LAYERS[layerMode];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [layerMode]);

  // Draw staff, routers, branches, and geofence zones
  useEffect(() => {
    const map = mapRef.current;
    const group = overlaysRef.current;
    if (!map || !group || !overview) return;

    group.clearLayers();
    const boundsPoints: Array<[number, number]> = [];

    // 1. Anchors (Routers, Branches, Custom Zones)
    for (const a of overview.anchors) {
      boundsPoints.push([a.lat, a.lng]);

      // Geofence perimeter circle
      if (a.geofenceRadiusM > 0) {
        const geoColor =
          a.entityType === 'ROUTER'
            ? '#0891b2'
            : a.entityType === 'BRANCH'
            ? '#d97706'
            : '#7c3aed';
        L.circle([a.lat, a.lng], {
          radius: a.geofenceRadiusM,
          color: geoColor,
          weight: 1.5,
          dashArray: '6 5',
          fillColor: geoColor,
          fillOpacity: 0.08,
        }).addTo(group);
      }

      // Wi-Fi Router coverage radius
      if (a.entityType === 'ROUTER' && a.coverageRadiusM && a.coverageRadiusM > 0) {
        L.circle([a.lat, a.lng], {
          radius: a.coverageRadiusM,
          color: '#06b6d4',
          weight: 1,
          fillColor: '#06b6d4',
          fillOpacity: 0.16,
        }).addTo(group);
      }

      const icon =
        a.entityType === 'ROUTER'
          ? createPinIcon({ bg: '#0e7490', text: 'WiFi', shape: 'rounded' })
          : a.entityType === 'BRANCH'
          ? createPinIcon({ bg: '#b45309', text: 'HQ', shape: 'rounded' })
          : createPinIcon({ bg: '#6d28d9', text: 'Z', shape: 'rounded' });

      const mapsUrl = `https://www.google.com/maps?q=${encodeURIComponent(`${a.lat},${a.lng}`)}`;
      const popupLines = [
        `${a.entityType} · ${a.lat.toFixed(6)}, ${a.lng.toFixed(6)}`,
        `${t('Geofence', 'Geofence')}: ${a.geofenceRadiusM}m${
          a.coverageRadiusM ? ` · Wi-Fi: ${a.coverageRadiusM}m` : ''
        }`,
      ];
      if (a.notes) popupLines.push(a.notes);

      L.marker([a.lat, a.lng], { icon })
        .bindPopup(buildPopupEl(a.name, popupLines, mapsUrl))
        .addTo(group);
    }

    // 2. Staff live positions
    for (const s of overview.staffLocations) {
      const lat = s.latestLocation.lat;
      const lng = s.latestLocation.lng;
      if (lat === null || lng === null) continue;
      boundsPoints.push([lat, lng]);

      if (s.latestLocation.accuracyM && s.latestLocation.accuracyM > 0) {
        const isGps = s.latestLocation.source === 'GPS';
        L.circle([lat, lng], {
          radius: Math.min(s.latestLocation.accuracyM, 500),
          color: isGps ? '#10b981' : '#3b82f6',
          weight: 1,
          fillColor: isGps ? '#10b981' : '#3b82f6',
          fillOpacity: isGps ? 0.14 : 0.08,
        }).addTo(group);
      }

      const initials = s.name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'U';

      const icon = createPinIcon({
        bg: s.isOnline ? '#059669' : '#64748b',
        ring: s.isOnline ? '#34d399' : undefined,
        text: initials,
        pulse: s.isOnline,
        shape: 'circle',
      });

      const mapsUrl = `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`;
      const lines = [
        `${s.isOnline ? 'ONLINE' : 'Offline'} · ${s.role}`,
        s.latestLocation.source === 'GPS'
          ? `GPS: ${s.latestLocation.label || `${lat.toFixed(5)}, ${lng.toFixed(5)}`}${
              s.latestLocation.accuracyM !== null ? ` (±${s.latestLocation.accuracyM}m)` : ''
            }`
          : `IP (${t('makadirio', 'est.')}): ${s.latestLocation.label || ''}`,
      ];
      if (s.nearestAnchorName && s.distanceToNearestM !== null) {
        lines.push(
          `${s.insideGeofence ? 'Ndani ya' : 'Umbali hadi'} ${s.nearestAnchorName}: ${formatDistance(
            s.distanceToNearestM
          )}`
        );
      }
      if (s.speedMps !== null && s.speedMps > 0.5) {
        lines.push(`${t('Mwendo', 'Speed')}: ${(s.speedMps * 3.6).toFixed(1)} km/h`);
      }

      L.marker([lat, lng], { icon })
        .bindPopup(buildPopupEl(s.name, lines, mapsUrl))
        .addTo(group);
    }

    if (!fittedOnceRef.current && boundsPoints.length > 0) {
      fittedOnceRef.current = true;
      if (boundsPoints.length === 1) {
        map.setView(boundsPoints[0], 17);
      } else {
        map.fitBounds(L.latLngBounds(boundsPoints), { padding: [48, 48], maxZoom: 17 });
      }
    }
  }, [overview, t]);

  // Draw draft marker while editing/pinning an anchor
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (draftMarkerRef.current) {
      map.removeLayer(draftMarkerRef.current);
      draftMarkerRef.current = null;
    }
    if (!anchorForm) return;
    const lat = Number(anchorForm.lat);
    const lng = Number(anchorForm.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return;
    }
    const marker = L.marker([lat, lng], {
      draggable: true,
      icon: createPinIcon({ bg: '#dc2626', ring: '#f87171', text: 'PIN', pulse: true, shape: 'rounded' }),
    }).addTo(map);
    marker.on('dragend', () => {
      const ll = marker.getLatLng();
      setAnchorForm((prev) =>
        prev
          ? {
              ...prev,
              lat: String(Number(ll.lat.toFixed(6))),
              lng: String(Number(ll.lng.toFixed(6))),
            }
          : prev
      );
    });
    draftMarkerRef.current = marker;
    map.panTo([lat, lng]);
  }, [anchorForm]);

  // Draw 24h movement breadcrumb trail
  useEffect(() => {
    const group = trailLayerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();
    if (trailPoints.length === 0) return;
    const latLngs: Array<[number, number]> = trailPoints.map((w) => [w.lat, w.lng]);
    if (latLngs.length >= 2) {
      L.polyline(latLngs, {
        color: '#2563eb',
        weight: 4,
        opacity: 0.85,
        dashArray: '8 6',
      }).addTo(group);
      map.fitBounds(L.latLngBounds(latLngs), { padding: [50, 50], maxZoom: 18 });
    }
    const first = trailPoints[0];
    const last = trailPoints[trailPoints.length - 1];
    L.circleMarker([first.lat, first.lng], {
      radius: 6,
      color: '#1e3a8a',
      fillColor: '#60a5fa',
      fillOpacity: 1,
    })
      .bindPopup(buildPopupEl(t('Mwanzo wa Njia', 'Trail Start'), [formatDateTime(first.recordedAt)]))
      .addTo(group);
    L.circleMarker([last.lat, last.lng], {
      radius: 7,
      color: '#065f46',
      fillColor: '#10b981',
      fillOpacity: 1,
    })
      .bindPopup(buildPopupEl(t('Mwisho wa Njia', 'Latest Point'), [formatDateTime(last.recordedAt)]))
      .addTo(group);
  }, [trailPoints, t]);

  const focusCoords = (lat: number, lng: number, zoom = 18) => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([lat, lng], zoom, { animate: true });
  };

  const handleLoadTrail = async (targetUserId: string) => {
    if (trailUserId === targetUserId) {
      setTrailUserId(null);
      setTrailPoints([]);
      setTrailDistanceM(0);
      return;
    }
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/gps/trail?userId=${encodeURIComponent(targetUserId)}&hours=24`
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        totalDistanceM: number;
        waypoints: GpsWaypointRecord[];
      };
      setTrailUserId(targetUserId);
      setTrailPoints(data.waypoints || []);
      setTrailDistanceM(data.totalDistanceM || 0);
      if (!data.waypoints || data.waypoints.length === 0) {
        setNotice({
          type: 'ok',
          text: t(
            'Hakuna historia ya mwenendo wa GPS kwa masaa 24 yaliyopita bado.',
            'No GPS movement trail recorded in the last 24 hours yet.'
          ),
        });
      }
    } catch {
      // Ignore
    }
  };

  const handleCalibrateHere = async () => {
    setCalibrating(true);
    setNotice(null);
    try {
      const res = await onCaptureHighPrecision(7000);
      if (res.ok && res.coords) {
        setAnchorForm((prev) =>
          prev
            ? {
                ...prev,
                lat: String(res.coords!.lat),
                lng: String(res.coords!.lng),
              }
            : prev
        );
        focusCoords(res.coords.lat, res.coords.lng, 19);
        setNotice({
          type: 'ok',
          text: t(
            `GPS imekamata kwa usahihi wa juu (±${res.coords.accuracyM ?? '?'}m, sampuli ${res.samples ?? 1}). Hakiki kisha Hifadhi Pin.`,
            `High-precision GPS locked (±${res.coords.accuracyM ?? '?'}m, ${res.samples ?? 1} samples). Verify and Save Pin.`
          ),
        });
      } else {
        setNotice({
          type: 'err',
          text: t(
            'Imeshindwa kupata GPS hapa. Ruhusu Location kwenye kivinjari au bofya moja kwa moja kwenye ramani.',
            'Could not lock GPS here. Allow Location in browser or click directly on the map.'
          ),
        });
      }
    } finally {
      setCalibrating(false);
    }
  };

  const handleSaveAnchor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!anchorForm) return;
    const lat = Number(anchorForm.lat);
    const lng = Number(anchorForm.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setNotice({
        type: 'err',
        text: t('Weka latitude/longitude sahihi au chagua kwenye ramani.', 'Enter valid coordinates or pick on the map.'),
      });
      return;
    }
    setSavingAnchor(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/gps/anchors', {
        method: 'POST',
        body: JSON.stringify({
          id: anchorForm.id || null,
          entityType: anchorForm.entityType,
          entityId: anchorForm.entityId || null,
          name: anchorForm.name.trim(),
          lat,
          lng,
          geofenceRadiusM: Number(anchorForm.geofenceRadiusM) || 100,
          coverageRadiusM:
            anchorForm.entityType === 'ROUTER'
              ? Number(anchorForm.coverageRadiusM) || 120
              : null,
          notes: anchorForm.notes.trim() || null,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || t('Imeshindwa kuhifadhi pin.', 'Failed to save pin.') });
        return;
      }
      setAnchorForm(null);
      setPickOnMapMode(false);
      setNotice({
        type: 'ok',
        text: t('Pin ya GPS imehifadhiwa kwa usahihi!', 'GPS anchor saved precisely!'),
      });
      await loadOverview(true);
      focusCoords(lat, lng, 18);
    } finally {
      setSavingAnchor(false);
    }
  };

  const handleDeleteAnchor = async (anchor: GpsAnchorRecord) => {
    const res = await authFetch(`/api/gps/anchors/${encodeURIComponent(anchor.id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setNotice({ type: 'ok', text: t('Pin imeondolewa.', 'Anchor removed.') });
      await loadOverview(true);
    }
  };

  const handleSendAlarm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alarmTarget) return;
    setSendingAlarm(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/alarms', {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: alarmTarget.userId,
          alsoSendSms: alarmSendSms,
          message:
            alarmMessage.trim() ||
            t('Owner anakuhitaji mara moja.', 'Owner needs you urgently.'),
        }),
      });
      const data = (await res.json()) as {
        deliveredOnlineCount?: number;
        pushSentCount?: number;
        smsQueued?: boolean;
        targetPhoneLast4?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || t('Imeshindwa kupiga alarm.', 'Failed to ring alarm.') });
        return;
      }
      const liveCount = Number(data.deliveredOnlineCount || 0);
      const pushCount = Number(data.pushSentCount || 0);
      const parts: string[] = [];
      if (liveCount > 0) parts.push(t(`App wazi: ${liveCount}`, `Live app: ${liveCount}`));
      if (pushCount > 0) parts.push(t(`Push (background): ${pushCount}`, `Background push: ${pushCount}`));
      if (data.smsQueued) {
        parts.push(
          t(
            `SMS imewekwa foleni (***${data.targetPhoneLast4 || '****'})`,
            `Urgent SMS queued (***${data.targetPhoneLast4 || '****'})`
          )
        );
      }
      setNotice({
        type: 'ok',
        text:
          parts.length > 0
            ? `${t(`Alarm imetumwa kwa ${alarmTarget.name}`, `Alarm sent to ${alarmTarget.name}`)} · ${parts.join(' · ')}`
            : t(
                `Alarm imepangwa kwa ${alarmTarget.name}. Itapiga mara tu atakapoonekana online.`,
                `Alarm queued for ${alarmTarget.name}. It will ring when they come online.`
              ),
      });
      setAlarmTarget(null);
      await loadOverview(true);
    } finally {
      setSendingAlarm(false);
    }
  };

  const customZones = useMemo(
    () => (overview?.anchors || []).filter((a) => a.entityType === 'ZONE'),
    [overview]
  );

  const onlineStaffCount = useMemo(
    () => (overview?.staffLocations || []).filter((s) => s.isOnline).length,
    [overview]
  );

  const pinnedRoutersCount = useMemo(
    () => (overview?.routers || []).filter((r) => Boolean(r.anchor)).length,
    [overview]
  );

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-3xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-sm">
              <Navigation className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display font-extrabold text-lg text-royal-950 leading-tight">
                {t('Kituo cha GPS & Ramani (GIS)', 'Live GPS & GIS Command Center')}
              </h1>
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                  <Radio className="w-3.5 h-3.5 animate-pulse" />
                  <span>
                    {isRealtimeConnected
                      ? t('Mubashara (Live)', 'Live Connected')
                      : t('Inaunganisha...', 'Connecting...')}
                  </span>
                </span>
                <span>·</span>
                <span>
                  {t('Online:', 'Online:')} {onlineStaffCount}/{overview?.staffLocations.length ?? 0}
                </span>
                <span>·</span>
                <span>
                  {t('Router Zenye Pin:', 'Pinned Routers:')} {pinnedRoutersCount}/{overview?.routers.length ?? 0}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onRequestGps().then((r) => {
              if (r.ok && r.coords) {
                focusCoords(r.coords.lat, r.coords.lng, 18);
                setNotice({
                  type: 'ok',
                  text: t(
                    `GPS yako imesasishwa (±${r.coords.accuracyM ?? '?'}m).`,
                    `Your GPS updated (±${r.coords.accuracyM ?? '?'}m).`
                  ),
                });
              }
            })}
            className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Crosshair className="w-4 h-4" />
            <span>
              {gpsStatus === 'GRANTED'
                ? t('Nielekeze Nilipo', 'Locate Me')
                : t('Washa GPS', 'Enable GPS')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void loadOverview(false)}
            className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('Onyesha Upya', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-2xl px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 border ${
            notice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main GIS Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Interactive Map Column */}
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
          {/* Map Toolbar */}
          <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
            <div className="inline-flex items-center gap-1 bg-white border border-slate-200 rounded-xl p-1 text-xs">
              <Layers className="w-3.5 h-3.5 text-slate-400 ml-1.5 mr-0.5" />
              {([
                { id: 'SATELLITE', label: t('Setilaiti', 'Satellite') },
                { id: 'STREET', label: t('Mtaa', 'Street') },
                { id: 'DARK', label: t('Giza', 'Dark') },
              ] as const).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLayerMode(item.id)}
                  className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                    layerMode === item.id
                      ? 'bg-royal-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
              {pickOnMapMode && (
                <span className="px-2.5 py-1 rounded-lg bg-red-600 text-white animate-pulse">
                  {t('Bofya mahali kwenye ramani kuweka pin...', 'Click anywhere on the map to drop pin...')}
                </span>
              )}
              {trailUserId && (
                <button
                  type="button"
                  onClick={() => {
                    setTrailUserId(null);
                    setTrailPoints([]);
                    setTrailDistanceM(0);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Route className="w-3 h-3" />
                  <span>
                    {t('Njia:', 'Trail:')} {formatDistance(trailDistanceM)} ({trailPoints.length}) · ✕
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Explicit height so Leaflet never collapses */}
          <div
            ref={mapContainerRef}
            className={`w-full h-[430px] sm:h-[520px] lg:h-[600px] z-0 ${
              pickOnMapMode ? 'cursor-crosshair' : ''
            }`}
          />

          {/* Compact Legend */}
          <div className="px-4 py-2 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 bg-white">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
              {t('Mfanyakazi Online', 'Staff Online')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
              {t('Offline', 'Offline')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded bg-cyan-700" />
              {t('Wi-Fi Router (+ wigo wa mawimbi)', 'Wi-Fi Router (+ coverage)')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded bg-amber-700" />
              {t('Tawi / Duka (+ geofence)', 'Branch / Shop (+ geofence)')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded bg-violet-700" />
              {t('Eneo Maalum (Zone)', 'Custom Zone')}
            </span>
          </div>
        </div>

        {/* Right Command Panel */}
        <div className="xl:col-span-4 space-y-4">
          {/* Quick Alarm Composer */}
          {alarmTarget && (
            <form
              onSubmit={handleSendAlarm}
              className="bg-red-50 border-2 border-red-300 rounded-3xl p-4 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-red-950 flex items-center gap-1.5">
                  <BellRing className="w-4 h-4 text-red-600" />
                  <span>
                    {t(`Pigisha Alarm: ${alarmTarget.name}`, `Ring Alarm: ${alarmTarget.name}`)}
                  </span>
                </div>
                <button type="button" onClick={() => setAlarmTarget(null)} className="cursor-pointer">
                  <X className="w-4 h-4 text-red-700" />
                </button>
              </div>
              <input
                type="text"
                maxLength={240}
                value={alarmMessage}
                onChange={(e) => setAlarmMessage(e.target.value)}
                placeholder={t('Owner anakuhitaji mara moja...', 'Owner needs you urgently...')}
                className="w-full h-10 px-3 rounded-xl border border-red-300 bg-white"
              />
              <label className="flex items-center gap-2 text-[11px] text-red-900 font-medium cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={alarmSendSms}
                  onChange={(e) => setAlarmSendSms(e.target.checked)}
                  className="rounded border-red-400 accent-red-600"
                />
                <span>
                  {t(
                    'Tuma pia SMS ya dharura ([AVALON ALARM]) ikipigwa app ikiwa imefungwa',
                    'Also send urgent SMS ([AVALON ALARM]) to wake phone when app is closed'
                  )}
                </span>
              </label>
              <button
                type="submit"
                disabled={sendingAlarm}
                className="w-full min-h-[38px] rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {sendingAlarm ? t('Inapiga...', 'Ringing...') : t('Pigisha Sasa', 'Send Alarm')}
              </button>
            </form>
          )}

          {/* Anchor Pin / Calibration Editor (Owner Only) */}
          {isOwner && anchorForm && (
            <form
              onSubmit={handleSaveAnchor}
              className="bg-white border-2 border-cyan-500 rounded-3xl p-4 space-y-3 text-xs shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-cyan-700" />
                  <span>
                    {anchorForm.entityType === 'ROUTER'
                      ? t('Weka Pin ya Wi-Fi Router', 'Pin Wi-Fi Router')
                      : anchorForm.entityType === 'BRANCH'
                      ? t('Weka Pin ya Tawi', 'Pin Branch Location')
                      : t('Weka Eneo / Geofence', 'Add Geofence Zone')}
                  </span>
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setAnchorForm(null);
                    setPickOnMapMode(false);
                  }}
                  className="cursor-pointer text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setPickOnMapMode(true)}
                  className={`min-h-[34px] px-3 rounded-xl font-bold inline-flex items-center gap-1 cursor-pointer ${
                    pickOnMapMode
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{t('Bofya Kwenye Ramani', 'Pick on Map')}</span>
                </button>
                <button
                  type="button"
                  disabled={calibrating}
                  onClick={() => void handleCalibrateHere()}
                  className="min-h-[34px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>
                    {calibrating
                      ? t('Inanasa GPS...', 'Locking GPS...')
                      : t('Nasa GPS Hapa', 'Lock GPS Here')}
                  </span>
                </button>
              </div>

              <input
                type="text"
                required
                value={anchorForm.name}
                onChange={(e) => setAnchorForm({ ...anchorForm, name: e.target.value })}
                placeholder={t('Jina (mf. Router Kariakoo)', 'Name (e.g. Router Kariakoo)')}
                className="w-full h-9 px-3 rounded-xl border border-slate-200"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={anchorForm.lat}
                  onChange={(e) => setAnchorForm({ ...anchorForm, lat: e.target.value })}
                  placeholder="Latitude (-6.792400)"
                  className="h-9 px-3 rounded-xl border border-slate-200 font-mono"
                />
                <input
                  type="text"
                  required
                  value={anchorForm.lng}
                  onChange={(e) => setAnchorForm({ ...anchorForm, lng: e.target.value })}
                  placeholder="Longitude (39.208300)"
                  className="h-9 px-3 rounded-xl border border-slate-200 font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-slate-500">
                    {t('Geofence (mita)', 'Geofence (m)')}
                  </span>
                  <input
                    type="number"
                    min={10}
                    max={10000}
                    value={anchorForm.geofenceRadiusM}
                    onChange={(e) =>
                      setAnchorForm({ ...anchorForm, geofenceRadiusM: e.target.value })
                    }
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 font-mono"
                  />
                </label>
                {anchorForm.entityType === 'ROUTER' && (
                  <label className="space-y-1">
                    <span className="text-[11px] font-semibold text-slate-500">
                      {t('Wigo wa Wi-Fi (mita)', 'Wi-Fi range (m)')}
                    </span>
                    <input
                      type="number"
                      min={10}
                      max={5000}
                      value={anchorForm.coverageRadiusM}
                      onChange={(e) =>
                        setAnchorForm({ ...anchorForm, coverageRadiusM: e.target.value })
                      }
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 font-mono"
                    />
                  </label>
                )}
              </div>
              <input
                type="text"
                value={anchorForm.notes}
                onChange={(e) => setAnchorForm({ ...anchorForm, notes: e.target.value })}
                placeholder={t('Maelezo (mf. ghorofa ya 2, nguzo ya bluu)', 'Notes (optional)')}
                className="w-full h-9 px-3 rounded-xl border border-slate-200"
              />
              <button
                type="submit"
                disabled={savingAnchor}
                className="w-full min-h-[38px] rounded-xl bg-royal-900 hover:bg-royal-800 text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {savingAnchor ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Pin ya GPS', 'Save GPS Pin')}
              </button>
            </form>
          )}

          {/* Tabbed Side List */}
          <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
            <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50 text-[11px] font-bold">
              {([
                { id: 'STAFF', icon: Users, label: t('Watu', 'Staff') },
                { id: 'ROUTERS', icon: Wifi, label: t('Routers', 'Routers') },
                { id: 'BRANCHES', icon: Building2, label: t('Matawi', 'Shops') },
                { id: 'ZONES', icon: MapPin, label: t('Zones', 'Zones') },
              ] as const).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSideTab(item.id)}
                    className={`py-2.5 px-1 flex flex-col items-center gap-0.5 cursor-pointer border-b-2 ${
                      sideTab === item.id
                        ? 'border-royal-900 text-royal-950 bg-white'
                        : 'border-transparent text-slate-500 hover:text-royal-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="max-h-[460px] overflow-y-auto divide-y divide-slate-100 text-xs">
              {sideTab === 'STAFF' &&
                (overview?.staffLocations || []).map((s) => {
                  const hasCoords =
                    s.latestLocation.lat !== null && s.latestLocation.lng !== null;
                  const mapsUrl = hasCoords
                    ? `https://www.google.com/maps?q=${encodeURIComponent(
                        `${s.latestLocation.lat},${s.latestLocation.lng}`
                      )}`
                    : null;
                  return (
                    <div key={s.userId} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-royal-950 flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                s.isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                              }`}
                            />
                            <span className="truncate">{s.name}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {s.role} · {s.isOnline ? 'ONLINE' : 'Offline'}
                            {s.latestLocation.source === 'GPS' &&
                            s.latestLocation.accuracyM !== null
                              ? ` · ±${s.latestLocation.accuracyM}m`
                              : s.latestLocation.source === 'IP'
                              ? ` · ${t('makadirio IP', 'IP est.')}`
                              : ''}
                          </div>
                          {s.nearestAnchorName && s.distanceToNearestM !== null && (
                            <div
                              className={`text-[11px] font-semibold mt-0.5 ${
                                s.insideGeofence ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {s.insideGeofence ? '● ' : '○ '}
                              {s.nearestAnchorName} ({formatDistance(s.distanceToNearestM)})
                            </div>
                          )}
                        </div>
                        {hasCoords && (
                          <button
                            type="button"
                            onClick={() =>
                              focusCoords(s.latestLocation.lat!, s.latestLocation.lng!, 18)
                            }
                            className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-bold text-royal-900 cursor-pointer shrink-0"
                          >
                            {t('Ona', 'Focus')}
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleLoadTrail(s.userId)}
                          className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                            trailUserId === s.userId
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Route className="w-3 h-3" />
                          <span>{t('Njia 24h', '24h Trail')}</span>
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => {
                              setAlarmTarget(s);
                              setAlarmMessage(
                                t('Owner anakuhitaji mara moja.', 'Owner needs you urgently.')
                              );
                            }}
                            className="min-h-[30px] px-2.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <BellRing className="w-3 h-3" />
                            <span>{t('Alarm', 'Alarm')}</span>
                          </button>
                        )}
                        {mapsUrl && (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[30px] px-2.5 rounded-lg border border-slate-200 text-blue-700 hover:bg-blue-50 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <span>Maps</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}

              {sideTab === 'ROUTERS' && (
                <>
                  {(overview?.routers || []).map((r) => (
                    <div key={r.id} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-royal-950 flex items-center gap-1.5">
                            <Wifi className="w-3.5 h-3.5 text-cyan-700 shrink-0" />
                            <span className="truncate">{r.name}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            SSID: {r.ssid} {r.ipOrHost ? `· ${r.ipOrHost}` : ''}
                          </div>
                          <div className="text-[11px] mt-0.5 font-mono">
                            {r.anchor ? (
                              <span className="text-emerald-700 font-semibold">
                                {r.anchor.lat.toFixed(5)}, {r.anchor.lng.toFixed(5)} · {r.anchor.coverageRadiusM || 120}m
                              </span>
                            ) : (
                              <span className="text-amber-700 font-sans">
                                {t('Haijapigwa pin ya GPS bado', 'Not pinned on map yet')}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {r.anchor && (
                            <button
                              type="button"
                              onClick={() => focusCoords(r.anchor!.lat, r.anchor!.lng, 19)}
                              className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-bold text-royal-900 cursor-pointer"
                            >
                              {t('Ona', 'Focus')}
                            </button>
                          )}
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => {
                                setAnchorForm({
                                  id: r.anchor?.id || null,
                                  entityType: 'ROUTER',
                                  entityId: r.id,
                                  name: r.name,
                                  lat: r.anchor
                                    ? String(r.anchor.lat)
                                    : lastCoords
                                    ? String(lastCoords.lat)
                                    : '',
                                  lng: r.anchor
                                    ? String(r.anchor.lng)
                                    : lastCoords
                                    ? String(lastCoords.lng)
                                    : '',
                                  geofenceRadiusM: String(r.anchor?.geofenceRadiusM || 80),
                                  coverageRadiusM: String(r.anchor?.coverageRadiusM || 150),
                                  notes: r.anchor?.notes || '',
                                });
                                if (!r.anchor) setPickOnMapMode(true);
                              }}
                              className="px-2 py-1 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white text-[11px] font-bold cursor-pointer"
                            >
                              {r.anchor ? t('Badili', 'Edit') : t('Weka Pin', 'Pin')}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  {(overview?.routers || []).length === 0 && (
                    <div className="p-4 text-slate-500">
                      {t(
                        'Hakuna Wi-Fi router zilizosajiliwa bado. Ukisajili kwenye Hotspot Wi-Fi zitatokea hapa kuwekwa pin.',
                        'No Wi-Fi routers registered yet. Routers added in Hotspot Wi-Fi will appear here for precise pinning.'
                      )}
                    </div>
                  )}
                </>
              )}

              {sideTab === 'BRANCHES' &&
                (overview?.branches || []).map((b) => (
                  <div key={`${b.source}-${b.id}`} className="p-3.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-royal-950 truncate">{b.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {b.source} · {b.locationLabel}
                      </div>
                      <div className="text-[11px] mt-0.5 font-mono">
                        {b.anchor ? (
                          <span className="text-emerald-700 font-semibold">
                            {b.anchor.lat.toFixed(5)}, {b.anchor.lng.toFixed(5)} · {b.anchor.geofenceRadiusM}m
                          </span>
                        ) : (
                          <span className="text-amber-700 font-sans">
                            {t('Haijapigwa pin bado', 'Not pinned yet')}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {b.anchor && (
                        <button
                          type="button"
                          onClick={() => focusCoords(b.anchor!.lat, b.anchor!.lng, 18)}
                          className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-bold text-royal-900 cursor-pointer"
                        >
                          {t('Ona', 'Focus')}
                        </button>
                      )}
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => {
                            setAnchorForm({
                              id: b.anchor?.id || null,
                              entityType: 'BRANCH',
                              entityId: b.id,
                              name: b.name,
                              lat: b.anchor
                                ? String(b.anchor.lat)
                                : lastCoords
                                ? String(lastCoords.lat)
                                : '',
                              lng: b.anchor
                                ? String(b.anchor.lng)
                                : lastCoords
                                ? String(lastCoords.lng)
                                : '',
                              geofenceRadiusM: String(b.anchor?.geofenceRadiusM || 100),
                              coverageRadiusM: '120',
                              notes: b.anchor?.notes || '',
                            });
                            if (!b.anchor) setPickOnMapMode(true);
                          }}
                          className="px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          {b.anchor ? t('Badili', 'Edit') : t('Weka Pin', 'Pin')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}

              {sideTab === 'ZONES' && (
                <>
                  {isOwner && (
                    <div className="p-3">
                      <button
                        type="button"
                        onClick={() => {
                          setAnchorForm({
                            entityType: 'ZONE',
                            name: '',
                            lat: lastCoords ? String(lastCoords.lat) : '',
                            lng: lastCoords ? String(lastCoords.lng) : '',
                            geofenceRadiusM: '150',
                            coverageRadiusM: '120',
                            notes: '',
                          });
                          setPickOnMapMode(true);
                        }}
                        className="w-full min-h-[36px] rounded-xl bg-violet-700 hover:bg-violet-800 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>{t('Ongeza Eneo / Geofence Mpya', 'Add Custom Zone / Geofence')}</span>
                      </button>
                    </div>
                  )}
                  {customZones.map((z) => (
                    <div key={z.id} className="p-3.5 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-royal-950 truncate">{z.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {z.lat.toFixed(5)}, {z.lng.toFixed(5)} · {z.geofenceRadiusM}m
                        </div>
                        {z.notes && <div className="text-[11px] text-slate-500">{z.notes}</div>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => focusCoords(z.lat, z.lng, 18)}
                          className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-bold text-royal-900 cursor-pointer"
                        >
                          {t('Ona', 'Focus')}
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteAnchor(z)}
                            className="p-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                            aria-label={t('Futa', 'Delete')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {customZones.length === 0 && (
                    <div className="p-4 text-slate-500">
                      {t(
                        'Hakuna maeneo maalum (zones) bado. Ongeza ili kupima umbali na kufuatilia geofence.',
                        'No custom geofence zones yet.'
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
