# AVALON BUSINESS MANAGEMENT SYSTEM — Backup & Recovery Procedures

## 1. Architecture Summary

- **Engine**: SQLite (`node:sqlite`) in `WAL` mode (non-prod default `data/avalon.sqlite`; production requires `AVALON_DB_PATH` inside `/var/data`, e.g. `/var/data/avalon.sqlite`).
- **Snapshot Mechanism**: Consistent online snapshots using `VACUUM INTO`, producing standalone, transactionally consistent SQLite files without blocking readers.
- **Encryption**: AES-256-GCM authenticated encryption with per-backup random 16-byte salt, 12-byte IV, GCM auth tag, and `scrypt` key derivation from `AVALON_BACKUP_ENCRYPTION_KEY` (at least 32 characters required in production).
- **Integrity Verification**: SHA-256 checksum recorded in both sidecar `.manifest.json` and SQLite `backup_history`, verified alongside `PRAGMA integrity_check` and `PRAGMA foreign_key_check`.
- **Render Persistent Disk vs. Off-Site Replication**: Storing backups at `/var/data/backups` protects against logical DB corruption or accidental overwrites on the same Render persistent volume, **not** catastrophic disk loss or Render account compromise. True disaster recovery requires replicating `.sqlite.enc` and `.manifest.json` artifacts to an independent S3-compatible bucket (Amazon S3, Cloudflare R2, or Backblaze B2) via `OffsiteBackupAdapter` or an external bucket sync cron/worker, storing `AVALON_BACKUP_ENCRYPTION_KEY` separately from the backup bucket.

## 2. Configuration Environment Variables

- `AVALON_DB_PATH`: SQLite file path (**required** absolute path inside `AVALON_PERSISTENT_ROOT` / `/var/data` when `NODE_ENV=production`).
- `AVALON_BACKUP_DIR`: Directory for encrypted snapshots (**required** absolute path inside `AVALON_PERSISTENT_ROOT` / `/var/data` when `NODE_ENV=production`; dev default: `./data/backups`).
- `AVALON_BACKUP_ENCRYPTION_KEY`: Passphrase (>= 32 chars **required at startup in production**; >= 16 chars if set in non-prod).
- `AVALON_BACKUP_INTERVAL_MS`: Automated backup cadence (default `21600000` = 6 hours; `0` disables timer).
- `AVALON_BACKUP_RETENTION`: Number of rolling non-pre-restore backups to keep locally (default `14`).
- `AVALON_OFFSITE_BACKUP_DIR`: Optional mounted off-site replication directory path (local mount fallback only; does not replace remote S3/R2/B2 replication).

## 3. Manual Operations (CLI)

```bash
# Run an immediate encrypted snapshot + integrity check
npx tsx scripts/backup-cli.ts backup

# Inspect database health & applied migrations
npx tsx scripts/backup-cli.ts health

# List recorded backup history
npx tsx scripts/backup-cli.ts list

# Verify decryption, SHA-256 checksum, and SQLite PRAGMA integrity of a backup
npx tsx scripts/backup-cli.ts verify <backup-id-or-filename>
```

## 4. Owner API Endpoints

- `GET /api/admin/db-health` (Owner / Auditor): Journal mode, `PRAGMA integrity_check`, `foreign_key_check`, migrations, and row counts.
- `GET /api/admin/backups` (Owner): Current backup configuration & recent backup history.
- `POST /api/admin/backups/run` (Owner): Triggers immediate encrypted backup + verification + off-site copy.
- `POST /api/admin/backups/verify` (Owner): Re-verifies a stored backup by `backupId`.
- `POST /api/admin/logs/archive` (Owner): Moves audit/stock logs older than `retentionDays` (`>= 30`) into `*_archive` tables inside a single transaction without deleting history.

## 5. Disaster Recovery Restoration Procedure

1. **Stop the AVALON Node server** so no writes occur during final swap.
2. **Verify the candidate backup before touching live files**:
   ```bash
   AVALON_BACKUP_ENCRYPTION_KEY="<your-key>" npx tsx scripts/backup-cli.ts verify <backup-filename>
   ```
3. **Execute verified restore** (automatically saves a `PRE_RESTORE` snapshot of the current database, verifies staged decryption + checksum + `PRAGMA integrity_check` + `PRAGMA foreign_key_check` first, removes stale `-wal`/`-shm` sidecars, replaces target DB, and re-verifies):
   ```bash
   AVALON_BACKUP_ENCRYPTION_KEY="<your-key>" npx tsx scripts/backup-cli.ts restore ./data/backups/<backup-filename>
   ```
4. **Confirm database health** and restart the server:
   ```bash
   npx tsx scripts/backup-cli.ts health
   npm start
   ```
5. **Post-restore verification**: Sign in as Owner, inspect Money Services opening/closing float balances, recent POS receipts, and audit trail timestamps.
