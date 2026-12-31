import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const CHUNK_RELOAD_TS_KEY = 'avalon_chunk_reload_ts_v1';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export function isChunkLoadError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const name = (error instanceof Error ? error.name : '').toLowerCase();
  return (
    name.includes('chunkloaderror') ||
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('loading chunk') ||
    msg.includes('unable to preload css')
  );
}

export async function clearSwCachesOnly(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {
    // Ignore SW cleanup failure
  }
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // Ignore CacheStorage cleanup failure
  }
}

export function clearChunkReloadCooldown(): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(CHUNK_RELOAD_TS_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function attemptChunkAutoReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawTs = window.sessionStorage.getItem(CHUNK_RELOAD_TS_KEY);
    const lastTs = rawTs ? Number(rawTs) : 0;
    const now = Date.now();
    if (Number.isFinite(lastTs) && lastTs > 0 && now - lastTs < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_TS_KEY, String(now));
  } catch {
    return false;
  }

  void clearSwCachesOnly().finally(() => {
    try {
      window.location.reload();
    } catch {
      window.location.href = window.location.href;
    }
  });
  return true;
}

export function preloadComponent(importer: () => Promise<unknown>): void {
  try {
    if (typeof window !== 'undefined') {
      void importer().catch(() => {
        // Silently catch background prefetch errors (e.g. offline)
      });
    }
  } catch {
    // Ignore prefetch triggers
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      const mod = await importer();
      clearChunkReloadCooldown();
      return mod;
    } catch (firstErr) {
      if (!isChunkLoadError(firstErr)) {
        throw firstErr;
      }

      // Brief pause + silent retry covers momentary network drops or server restarts
      await new Promise((resolve) => window.setTimeout(resolve, 650));
      try {
        const retryMod = await importer();
        clearChunkReloadCooldown();
        return retryMod;
      } catch (retryErr) {
        if (isChunkLoadError(retryErr) && attemptChunkAutoReload()) {
          // Wait max 3.5s for page reload; if reload is prevented or delayed, throw so UI retry button displays
          return await new Promise<{ default: T }>((_, reject) => {
            window.setTimeout(() => reject(retryErr), 3500);
          });
        }
        throw retryErr;
      }
    }
  });
}

