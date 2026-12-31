import { useEffect, useRef, useState } from 'react';

const VISITOR_STORAGE_KEY = 'avalon_public_visitor_id_v1';
const DISPLAY_NAME_KEY = 'avalon_public_display_name_v1';

export function getOrCreatePublicVisitorId(): string {
  if (typeof window === 'undefined') return 'visitor-ssr';
  try {
    const existing = window.localStorage.getItem(VISITOR_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,72}$/.test(existing)) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `vis-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
        : `vis-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem(VISITOR_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `vis-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function loadSavedPublicAuthorName(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(DISPLAY_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function savePublicAuthorName(name: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = name.trim();
    if (clean) {
      window.localStorage.setItem(DISPLAY_NAME_KEY, clean.slice(0, 40));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export interface PublicLiveEvent {
  type: string;
  serverTime?: string;
  [key: string]: unknown;
}

export function usePublicLiveSocket(
  onEvent: (event: PublicLiveEvent) => void,
  enabled = true
): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(onEvent);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let active = true;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let retryDelayMs = 1500;

    const connect = () => {
      if (!active) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const url = `${proto}//${window.location.host}/api/public/live/ws`;
        ws = new WebSocket(url);

        ws.onopen = () => {
          if (!active) return;
          setConnected(true);
          retryDelayMs = 1500;
        };

        ws.onmessage = (ev) => {
          if (!active) return;
          try {
            const parsed = JSON.parse(String(ev.data)) as PublicLiveEvent;
            if (parsed && typeof parsed.type === 'string') {
              onEventRef.current(parsed);
            }
          } catch {
            // Ignore malformed message
          }
        };

        ws.onclose = () => {
          if (!active) return;
          setConnected(false);
          // Do not retry while app is minimized/hidden in background
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            return;
          }
          retryTimer = window.setTimeout(() => {
            retryDelayMs = Math.min(12_000, Math.round(retryDelayMs * 1.6));
            connect();
          }, retryDelayMs);
        };

        ws.onerror = () => {
          try {
            ws?.close();
          } catch {
            // Ignore
          }
        };
      } catch {
        setConnected(false);
      }
    };

    const onVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'visible') {
        if (!ws || ws.readyState === WebSocket.CLOSED) {
          connect();
        }
      } else {
        // Close background socket when user locks screen or switches apps to save mobile data
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer);
          retryTimer = null;
        }
        try {
          ws?.close();
        } catch {
          // Ignore
        }
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    connect();

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      try {
        ws?.close();
      } catch {
        // Ignore
      }
    };
  }, [enabled]);

  return { connected };
}
