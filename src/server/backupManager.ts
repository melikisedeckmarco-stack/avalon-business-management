import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  type BackupHistoryRecord,
  closeDb,
  createSqliteVacuumSnapshot,
  getBackupHistoryById,
  getPersistentStorageRoot,
  isManagedCloudRunDeploy,
  isPathWithinRoot,
  listBackupHistory,
  recordBackupHistory,
  resolveDbPath,
  resolveWritableCloudRunStoragePath,
} from '../db/sqliteStore.ts';
import { isProductionRuntime } from './authSecurity.ts';

const BACKUP_MAGIC = Buffer.from('AVALONBAK1', 'ascii'); // 10 bytes
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;

export interface OffsiteBackupAdapter {
  name: string;
  replicate(localFilePath: string, manifestPath: string): string | null;
}

export function resolveBackupDir(): string {
  const raw = (process.env.AVALON_BACKUP_DIR || '').trim();
  if (isProductionRuntime()) {
    if (isManagedCloudRunDeploy()) {
      if (!raw) {
        return resolveWritableCloudRunStoragePath('backups');
      }
      if (!path.isAbsolute(raw)) {
        throw new Error(
          'FATAL STORAGE CONFIGURATION: AVALON_BACKUP_DIR must be an absolute path when NODE_ENV=production.'
        );
      }
      const resolved = path.resolve(raw);
      if ((process.env.AVALON_PERSISTENT_ROOT || '').trim()) {
        const root = getPersistentStorageRoot();
        if (!isPathWithinRoot(resolved, root, true)) {
          throw new Error(
            'FATAL STORAGE CONFIGURATION: AVALON_BACKUP_DIR must reside inside the configured persistent storage root when NODE_ENV=production.'
          );
        }
      }
      return resolved;
    }
    if (!raw) {
      throw new Error(
        'FATAL STORAGE CONFIGURATION: AVALON_BACKUP_DIR is required when NODE_ENV=production. Ephemeral fallback is disabled.'
      );
    }
    if (!path.isAbsolute(raw)) {
      throw new Error(
        'FATAL STORAGE CONFIGURATION: AVALON_BACKUP_DIR must be an absolute path when NODE_ENV=production.'
      );
    }
    const resolved = path.resolve(raw);
    const root = getPersistentStorageRoot();
    if (!isPathWithinRoot(resolved, root, true)) {
      throw new Error(
        'FATAL STORAGE CONFIGURATION: AVALON_BACKUP_DIR must reside inside the configured persistent storage root when NODE_ENV=production.'
      );
    }
    return resolved;
  }
  return raw ? path.resolve(raw) : path.resolve(process.cwd(), 'data', 'backups');
}

export function resolveOffsiteBackupDir(): string | null {
  const dir = (process.env.AVALON_OFFSITE_BACKUP_DIR || '').trim();
  if (!dir) return null;
  const resolved = path.resolve(dir);
  const liveDbDir = path.dirname(path.resolve(resolveDbPath()));
  const localBackupDir = path.resolve(resolveBackupDir());

  if (resolved === liveDbDir || resolved.startsWith(liveDbDir + path.sep)) {
    throw new Error(
      'FATAL BACKUP CONFIGURATION: AVALON_OFFSITE_BACKUP_DIR must not reside inside the live database directory.'
    );
  }
  if (resolved === localBackupDir || resolved.startsWith(localBackupDir + path.sep)) {
    throw new Error(
      'FATAL BACKUP CONFIGURATION: AVALON_OFFSITE_BACKUP_DIR must not reside inside the local backup directory.'
    );
  }
  return resolved;
}

function createFilesystemOffsiteAdapter(): OffsiteBackupAdapter | null {
  const targetDir = resolveOffsiteBackupDir();
  if (!targetDir) return null;
  return {
    name: 'filesystem-offsite-mount',
    replicate(localFilePath: string, manifestPath: string): string {
      fs.mkdirSync(targetDir, { recursive: true });
      const destFile = path.join(targetDir, path.basename(localFilePath));
      const destManifest = path.join(targetDir, path.basename(manifestPath));
      fs.copyFileSync(localFilePath, destFile);
      fs.copyFileSync(manifestPath, destManifest);
      return destFile;
    },
  };
}

function resolveEncryptionKey(explicitKey?: string): string | null {
  const key = (explicitKey ?? process.env.AVALON_BACKUP_ENCRYPTION_KEY ?? '').trim();
  const minLen = isProductionRuntime() ? 32 : 16;
  if (key.length > 0) {
    if (key.length < minLen) {
      throw new Error(
        `AVALON_BACKUP_ENCRYPTION_KEY must be at least ${minLen} characters.`
      );
    }
    return key;
  }
  if (isProductionRuntime() && !isManagedCloudRunDeploy()) {
    throw new Error(
      'AVALON_BACKUP_ENCRYPTION_KEY (>= 32 characters) is required for encrypted backups in production.'
    );
  }
  return null;
}

function encryptSnapshotBuffer(plaintext: Buffer, passphrase: string): Buffer {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([BACKUP_MAGIC, salt, iv, tag, ciphertext]);
}

function decryptSnapshotBuffer(payload: Buffer, passphrase: string): Buffer {
  const headerLen = BACKUP_MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN;
  if (payload.length <= headerLen) {
    throw new Error('Encrypted backup file is truncated or corrupted.');
  }
  const magic = payload.subarray(0, BACKUP_MAGIC.length);
  if (!magic.equals(BACKUP_MAGIC)) {
    throw new Error('Invalid encrypted backup header.');
  }
  let offset = BACKUP_MAGIC.length;
  const salt = payload.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;
  const iv = payload.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const tag = payload.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const ciphertext = payload.subarray(offset);

  const key = crypto.scryptSync(passphrase, salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export interface BackupVerificationResult {
  valid: boolean;
  integrityCheck: string;
  foreignKeyViolations: number;
  checksumSha256: string;
  checksumMatched: boolean;
  tableCounts: Record<string, number>;
}

function inspectStagedSqlite(
  stagedPath: string,
  expectedChecksum?: string
): BackupVerificationResult {
  const raw = fs.readFileSync(stagedPath);
  const actualSha = crypto.createHash('sha256').update(raw).digest('hex');
  const db = new DatabaseSync(stagedPath, { readOnly: true });
  try {
    const intRow = db.prepare(`PRAGMA integrity_check;`).get() as {
      integrity_check?: string;
    };
    const fkViolations = db.prepare(`PRAGMA foreign_key_check;`).all().length;
    const requiredTables = [
      'money_branches',
      'money_transactions',
      'biz_businesses',
      'biz_branches',
      'biz_products',
      'biz_inventory',
      'biz_sales',
      'app_users',
    ];
    const tableCounts: Record<string, number> = {};
    for (const tbl of requiredTables) {
      const row = db
        .prepare(`SELECT COUNT(*) AS cnt FROM "${tbl}"`)
        .get() as { cnt: number };
      tableCounts[tbl] = row.cnt;
    }
    const integrityCheck = intRow?.integrity_check || 'unknown';
    const checksumMatched = expectedChecksum
      ? actualSha === expectedChecksum
      : true;
    return {
      valid:
        integrityCheck === 'ok' && fkViolations === 0 && checksumMatched,
      integrityCheck,
      foreignKeyViolations: fkViolations,
      checksumSha256: actualSha,
      checksumMatched,
      tableCounts,
    };
  } finally {
    db.close();
  }
}

export function createDatabaseBackup(options: {
  backupType?: 'SCHEDULED' | 'MANUAL' | 'PRE_RESTORE';
  backupDir?: string;
  encryptionKey?: string;
  offsiteAdapter?: OffsiteBackupAdapter | null;
} = {}): {
  record: BackupHistoryRecord;
  backupPath: string;
  manifestPath: string;
} {
  const backupType = options.backupType || 'MANUAL';
  const backupDir = path.resolve(options.backupDir || resolveBackupDir());
  fs.mkdirSync(backupDir, { recursive: true });

  const encKey = resolveEncryptionKey(options.encryptionKey);
  const encrypted = Boolean(encKey);

  const id = `bak-${crypto.randomUUID()}`;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const tmpSnap = path.join(os.tmpdir(), `avalon-snap-${id}.sqlite`);

  try {
    createSqliteVacuumSnapshot(tmpSnap);
    const plainBytes = fs.readFileSync(tmpSnap);
    const checksumSha256 = crypto
      .createHash('sha256')
      .update(plainBytes)
      .digest('hex');

    const check = inspectStagedSqlite(tmpSnap, checksumSha256);
    if (!check.valid) {
      throw new Error(
        `Snapshot integrity verification failed (${check.integrityCheck}).`
      );
    }

    const fileName = encrypted
      ? `avalon-${stamp}-${backupType.toLowerCase()}.sqlite.enc`
      : `avalon-${stamp}-${backupType.toLowerCase()}.sqlite`;
    const backupPath = path.join(backupDir, fileName);
    const outBytes = encKey
      ? encryptSnapshotBuffer(plainBytes, encKey)
      : plainBytes;
    fs.writeFileSync(backupPath, outBytes, { mode: 0o600 });

    const manifestPath = `${backupPath}.manifest.json`;
    const createdAt = new Date().toISOString();
    const manifest = {
      id,
      createdAt,
      backupType,
      encrypted,
      algorithm: encrypted ? 'AES-256-GCM+SCRYPT' : 'NONE',
      checksumSha256,
      fileName,
      sizeBytes: outBytes.length,
      tableCounts: check.tableCounts,
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), {
      mode: 0o600,
    });

    const adapter =
      options.offsiteAdapter !== undefined
        ? options.offsiteAdapter
        : createFilesystemOffsiteAdapter();
    const offSiteTarget = adapter
      ? adapter.replicate(backupPath, manifestPath)
      : null;

    const record: BackupHistoryRecord = {
      id,
      createdAt,
      backupType,
      encrypted,
      checksumSha256,
      fileName,
      sizeBytes: outBytes.length,
      offSiteTarget,
      status: 'VERIFIED',
      verifiedAt: createdAt,
    };
    recordBackupHistory(record);

    pruneOldBackups(backupDir);
    return { record, backupPath, manifestPath };
  } finally {
    if (fs.existsSync(tmpSnap)) {
      fs.unlinkSync(tmpSnap);
    }
  }
}

function pruneOldBackups(backupDir: string): void {
  const raw = Number(process.env.AVALON_BACKUP_RETENTION || 14);
  const keepCount = Number.isFinite(raw) && raw >= 3 ? Math.floor(raw) : 14;
  const entries = fs
    .readdirSync(backupDir)
    .filter(
      (name) =>
        (name.endsWith('.sqlite') || name.endsWith('.sqlite.enc')) &&
        !name.includes('pre_restore')
    )
    .map((name) => {
      const full = path.join(backupDir, name);
      return { name, full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);

  for (const stale of entries.slice(keepCount)) {
    try {
      fs.unlinkSync(stale.full);
      const man = `${stale.full}.manifest.json`;
      if (fs.existsSync(man)) fs.unlinkSync(man);
    } catch {
      // Ignore prune failures
    }
  }
}

export function resolveBackupFileWithinDir(
  fileName: string,
  backupDir = resolveBackupDir()
): string {
  const baseDir = path.resolve(backupDir);
  const resolved = path.resolve(baseDir, path.basename(fileName));
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid backup file path outside backup directory.');
  }
  return resolved;
}

export function verifyDatabaseBackup(params: {
  backupId?: string;
  fileName?: string;
  backupDir?: string;
  encryptionKey?: string;
}): BackupVerificationResult & { backupId?: string; fileName: string } {
  const backupDir = path.resolve(params.backupDir || resolveBackupDir());
  let targetFileName = params.fileName || '';
  let expectedChecksum: string | undefined;

  if (params.backupId) {
    const rec = getBackupHistoryById(params.backupId);
    if (!rec) {
      throw new Error('Backup record not found.');
    }
    targetFileName = rec.fileName;
    expectedChecksum = rec.checksumSha256;
  }

  if (!targetFileName) {
    throw new Error('Backup file name or ID is required.');
  }

  const backupPath = resolveBackupFileWithinDir(targetFileName, backupDir);
  if (!fs.existsSync(backupPath)) {
    throw new Error(`Backup file does not exist: ${targetFileName}`);
  }

  const manifestPath = `${backupPath}.manifest.json`;
  if (!expectedChecksum && fs.existsSync(manifestPath)) {
    try {
      const man = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
        checksumSha256?: string;
      };
      expectedChecksum = man.checksumSha256;
    } catch {
      // Ignore malformed manifest; checksum verification will rely on integrity_check
    }
  }

  const rawPayload = fs.readFileSync(backupPath);
  const isEncrypted = backupPath.endsWith('.enc');
  let plainBytes: Uint8Array = rawPayload;
  if (isEncrypted) {
    const key = (
      params.encryptionKey ??
      process.env.AVALON_BACKUP_ENCRYPTION_KEY ??
      ''
    ).trim();
    if (!key) {
      throw new Error(
        'Encryption key is required to verify an encrypted backup file.'
      );
    }
    plainBytes = decryptSnapshotBuffer(rawPayload, key);
  }

  const tmpVerify = path.join(
    os.tmpdir(),
    `avalon-verify-${crypto.randomUUID()}.sqlite`
  );
  try {
    fs.writeFileSync(tmpVerify, plainBytes, { mode: 0o600 });
    const res = inspectStagedSqlite(tmpVerify, expectedChecksum);
    if (params.backupId && res.valid) {
      const rec = getBackupHistoryById(params.backupId);
      if (rec) {
        recordBackupHistory({
          ...rec,
          status: 'VERIFIED',
          verifiedAt: new Date().toISOString(),
        });
      }
    }
    return {
      ...res,
      backupId: params.backupId,
      fileName: targetFileName,
    };
  } finally {
    if (fs.existsSync(tmpVerify)) {
      fs.unlinkSync(tmpVerify);
    }
  }
}

export function restoreDatabaseFromBackup(params: {
  backupPath: string;
  targetDbPath?: string;
  encryptionKey?: string;
  expectedChecksum?: string;
  skipPreRestoreSnapshot?: boolean;
}): {
  restoredTo: string;
  preRestoreBackupPath: string | null;
  verification: BackupVerificationResult;
} {
  const backupPath = path.resolve(params.backupPath);
  const targetDbPath = path.resolve(params.targetDbPath || resolveDbPath());

  if (!fs.existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }

  let expectedChecksum = params.expectedChecksum;
  const manifestPath = `${backupPath}.manifest.json`;
  if (!expectedChecksum && fs.existsSync(manifestPath)) {
    const man = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      checksumSha256?: string;
    };
    expectedChecksum = man.checksumSha256;
  }

  const rawPayload = fs.readFileSync(backupPath);
  const isEncrypted = backupPath.endsWith('.enc');
  const plainBytes = isEncrypted
    ? decryptSnapshotBuffer(
        rawPayload,
        (() => {
          const k = (
            params.encryptionKey ??
            process.env.AVALON_BACKUP_ENCRYPTION_KEY ??
            ''
          ).trim();
          if (!k) {
            throw new Error(
              'Encryption key is required to restore an encrypted backup.'
            );
          }
          return k;
        })()
      )
    : rawPayload;

  const stagedPath = path.join(
    os.tmpdir(),
    `avalon-restore-stage-${crypto.randomUUID()}.sqlite`
  );
  try {
    fs.writeFileSync(stagedPath, plainBytes, { mode: 0o600 });
    const verification = inspectStagedSqlite(stagedPath, expectedChecksum);
    if (!verification.valid) {
      throw new Error(
        `Backup failed pre-restore verification (integrity=${verification.integrityCheck}, fkViolations=${verification.foreignKeyViolations}, checksumMatched=${verification.checksumMatched}). Restore aborted.`
      );
    }

    let preRestoreBackupPath: string | null = null;
    if (!params.skipPreRestoreSnapshot && fs.existsSync(targetDbPath)) {
      try {
        const pre = createDatabaseBackup({
          backupType: 'PRE_RESTORE',
          encryptionKey: params.encryptionKey,
          offsiteAdapter: null,
        });
        preRestoreBackupPath = pre.backupPath;
      } catch {
        // Fallback raw copy if encryption key omitted in dev restore
        const safetyCopy = `${targetDbPath}.pre-restore-${Date.now()}.sqlite`;
        fs.copyFileSync(targetDbPath, safetyCopy);
        preRestoreBackupPath = safetyCopy;
      }
    }

    closeDb();
    fs.mkdirSync(path.dirname(targetDbPath), { recursive: true });
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${targetDbPath}${suffix}`;
      if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
    }
    fs.copyFileSync(stagedPath, targetDbPath);

    // Verify reopened restored database
    const finalCheck = inspectStagedSqlite(targetDbPath, expectedChecksum);
    if (!finalCheck.valid) {
      throw new Error('Post-restore target verification failed.');
    }

    return {
      restoredTo: targetDbPath,
      preRestoreBackupPath,
      verification: finalCheck,
    };
  } finally {
    if (fs.existsSync(stagedPath)) {
      fs.unlinkSync(stagedPath);
    }
  }
}

export function getBackupScheduleSummary(): {
  backupDir: string;
  offsiteBackupDir: string | null;
  encryptionConfigured: boolean;
  intervalMs: number;
  retentionCount: number;
  recentBackups: BackupHistoryRecord[];
} {
  const intervalRaw = Number(
    process.env.AVALON_BACKUP_INTERVAL_MS ?? 6 * 60 * 60 * 1000
  );
  const intervalMs =
    Number.isFinite(intervalRaw) && intervalRaw >= 0 ? intervalRaw : 0;
  const retentionRaw = Number(process.env.AVALON_BACKUP_RETENTION ?? 14);
  const retentionCount =
    Number.isFinite(retentionRaw) && retentionRaw >= 3
      ? Math.floor(retentionRaw)
      : 14;
  return {
    backupDir: resolveBackupDir(),
    offsiteBackupDir: resolveOffsiteBackupDir(),
    encryptionConfigured:
      (process.env.AVALON_BACKUP_ENCRYPTION_KEY || '').trim().length >=
      (isProductionRuntime() ? 32 : 16),
    intervalMs,
    retentionCount,
    recentBackups: listBackupHistory(20),
  };
}

let scheduledTimer: ReturnType<typeof setInterval> | null = null;

export function startScheduledBackupRunner(): void {
  if (scheduledTimer) return;
  const intervalRaw = Number(
    process.env.AVALON_BACKUP_INTERVAL_MS ?? 6 * 60 * 60 * 1000
  );
  if (!Number.isFinite(intervalRaw) || intervalRaw <= 0) return;

  scheduledTimer = setInterval(() => {
    try {
      const hasEncKey =
        (process.env.AVALON_BACKUP_ENCRYPTION_KEY || '').trim().length >= 32;
      if (isProductionRuntime() && !hasEncKey) {
        console.warn(
          '[AVALON-BACKUP] Scheduled backup skipped in production: AVALON_BACKUP_ENCRYPTION_KEY (>= 32 chars) is not configured.'
        );
        return;
      }
      createDatabaseBackup({ backupType: 'SCHEDULED' });
    } catch (err) {
      console.error(
        '[AVALON-BACKUP] Scheduled backup failed:',
        err instanceof Error ? err.message : 'Unknown error'
      );
    }
  }, Math.max(intervalRaw, 60_000));

  if (typeof scheduledTimer.unref === 'function') {
    scheduledTimer.unref();
  }
}

export function stopScheduledBackupRunner(): void {
  if (scheduledTimer) {
    clearInterval(scheduledTimer);
    scheduledTimer = null;
  }
}

export function testRestoreIsolated(params: {
  backupId?: string;
  fileName?: string;
  backupDir?: string;
  encryptionKey?: string;
}): {
  valid: boolean;
  integrityCheck: string;
  foreignKeyViolations: number;
  checksumMatched: boolean;
  checksumSha256: string;
  tableCounts: Record<string, number>;
  testedFileName: string;
} {
  const backupDir = path.resolve(params.backupDir || resolveBackupDir());
  let targetFileName = params.fileName || '';
  let expectedChecksum: string | undefined;

  if (params.backupId) {
    const rec = getBackupHistoryById(params.backupId);
    if (!rec) {
      throw new Error(`Backup record not found: ${params.backupId}`);
    }
    targetFileName = rec.fileName;
    expectedChecksum = rec.checksumSha256;
  }

  if (!targetFileName) {
    throw new Error('Either backupId or fileName is required.');
  }

  const backupPath = resolveBackupFileWithinDir(targetFileName, backupDir);
  if (!fs.existsSync(backupPath)) {
    throw new Error(`Backup file not found on disk: ${targetFileName}`);
  }

  const manifestPath = `${backupPath}.manifest.json`;
  if (!expectedChecksum && fs.existsSync(manifestPath)) {
    const man = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      checksumSha256?: string;
    };
    expectedChecksum = man.checksumSha256;
  }

  const rawPayload = fs.readFileSync(backupPath);
  const isEncrypted = backupPath.endsWith('.enc');
  const plainBytes = isEncrypted
    ? decryptSnapshotBuffer(
        rawPayload,
        (() => {
          const k = (
            params.encryptionKey ??
            process.env.AVALON_BACKUP_ENCRYPTION_KEY ??
            ''
          ).trim();
          if (!k) {
            throw new Error(
              'Encryption key is required to restore an encrypted backup.'
            );
          }
          return k;
        })()
      )
    : rawPayload;

  const stagedPath = path.join(
    os.tmpdir(),
    `avalon-restore-test-${crypto.randomUUID()}.sqlite`
  );

  try {
    fs.writeFileSync(stagedPath, plainBytes, { mode: 0o600 });
    const verification = inspectStagedSqlite(stagedPath, expectedChecksum);
    return {
      valid: verification.valid,
      integrityCheck: verification.integrityCheck,
      foreignKeyViolations: verification.foreignKeyViolations,
      checksumMatched: verification.checksumMatched,
      checksumSha256: verification.checksumSha256,
      tableCounts: verification.tableCounts,
      testedFileName: targetFileName,
    };
  } finally {
    if (fs.existsSync(stagedPath)) {
      try {
        fs.unlinkSync(stagedPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

