import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  expireDueHotspotSessions,
  expireDueHotspotVoucherApplications,
  runSafeDbMaintenance,
} from '../db/sqliteStore.ts';
import { flushQueuedMessages } from './hotspotAndMessagingRoutes.ts';

export interface DistIntegrityStatus {
  checked: boolean;
  healthy: boolean;
  buildFingerprint: string;
  missingAssets: string[];
}

let watchdogTimer: ReturnType<typeof setInterval> | null = null;
let handlersRegistered = false;
let lastBuildFingerprint = 'dev';

export function getServerBuildFingerprint(distDir?: string, servingDist = false): string {
  if (!servingDist || !distDir) {
    return 'dev';
  }
  const indexHtmlPath = path.join(distDir, 'index.html');
  try {
    if (!fs.existsSync(indexHtmlPath)) return 'missing-dist';
    const stat = fs.statSync(indexHtmlPath);
    const raw = fs.readFileSync(indexHtmlPath, 'utf8');
    const hash = crypto
      .createHash('sha1')
      .update(`${stat.mtimeMs}:${raw.length}`)
      .digest('hex')
      .slice(0, 12);
    return hash;
  } catch {
    return 'unknown';
  }
}

export function verifyDistAssetsIntegrity(distDir: string): DistIntegrityStatus {
  const resolvedDistDir = path.resolve(distDir);
  const indexHtmlPath = path.join(resolvedDistDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    return {
      checked: true,
      healthy: false,
      buildFingerprint: 'missing-dist',
      missingAssets: ['index.html'],
    };
  }
  try {
    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    const matches = [...html.matchAll(/(?:src|href)=["'](\/assets\/[^"']+)["']/g)];
    const missingAssets: string[] = [];
    for (const m of matches) {
      const rel = m[1].replace(/^\/+/, '');
      const fullPath = path.resolve(resolvedDistDir, rel);
      if (!fullPath.startsWith(resolvedDistDir + path.sep) || !fs.existsSync(fullPath)) {
        missingAssets.push(m[1]);
      }
    }
    const fp = getServerBuildFingerprint(resolvedDistDir, true);
    return {
      checked: true,
      healthy: missingAssets.length === 0,
      buildFingerprint: fp,
      missingAssets,
    };
  } catch {
    return {
      checked: true,
      healthy: false,
      buildFingerprint: 'read-error',
      missingAssets: ['index.html'],
    };
  }
}

export function startServerSelfHealer(options: {
  distDir: string;
  shouldServeDist: boolean;
  onDistChanged?: () => void;
}): void {
  if (!handlersRegistered) {
    handlersRegistered = true;
    process.on('uncaughtException', (err) => {
      console.error('[AVALON SELF-HEALER] Caught non-fatal uncaughtException:', err);
    });
    process.on('unhandledRejection', (reason) => {
      console.error('[AVALON SELF-HEALER] Caught non-fatal unhandledRejection:', reason);
    });
  }

  lastBuildFingerprint = getServerBuildFingerprint(
    options.distDir,
    options.shouldServeDist
  );

  const runCycle = async () => {
    try {
      const maint = runSafeDbMaintenance();
      expireDueHotspotSessions();
      expireDueHotspotVoucherApplications();
      if (maint.outboxRequeued > 0) {
        await flushQueuedMessages().catch(() => {});
      }
    } catch (err) {
      console.error('[AVALON SELF-HEALER] Maintenance cycle warning:', err);
    }

    if (options.shouldServeDist) {
      const currentFp = getServerBuildFingerprint(options.distDir, true);
      if (currentFp !== lastBuildFingerprint) {
        lastBuildFingerprint = currentFp;
        try {
          options.onDistChanged?.();
        } catch {
          // Ignore callback error
        }
      }
      const integrity = verifyDistAssetsIntegrity(options.distDir);
      if (!integrity.healthy) {
        console.warn(
          '[AVALON SELF-HEALER] Dist asset mismatch detected:',
          integrity.missingAssets.join(', ')
        );
      }
    }
  };

  if (!watchdogTimer) {
    watchdogTimer = setInterval(() => {
      void runCycle();
    }, 3 * 60_000);
    if (typeof watchdogTimer.unref === 'function') {
      watchdogTimer.unref();
    }
  }
}

export function stopServerSelfHealer(): void {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}
