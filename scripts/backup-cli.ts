import dotenv from 'dotenv';
import {
  closeDb,
  getDbIntegrityReport,
} from '../src/db/sqliteStore.ts';
import {
  createDatabaseBackup,
  getBackupScheduleSummary,
  restoreDatabaseFromBackup,
  verifyDatabaseBackup,
} from '../src/server/backupManager.ts';

dotenv.config();

function usage(): void {
  console.log(`AVALON Backup & Recovery CLI
Usage:
  npx tsx scripts/backup-cli.ts backup
  npx tsx scripts/backup-cli.ts list
  npx tsx scripts/backup-cli.ts verify <backupFileNameOrId>
  npx tsx scripts/backup-cli.ts restore <backupPath> [targetDbPath]
  npx tsx scripts/backup-cli.ts health
`);
}

const [, , cmd, arg1, arg2] = process.argv;

try {
  if (cmd === 'backup') {
    const res = createDatabaseBackup({ backupType: 'MANUAL' });
    console.log(
      JSON.stringify(
        {
          ok: true,
          id: res.record.id,
          fileName: res.record.fileName,
          encrypted: res.record.encrypted,
          checksumSha256: res.record.checksumSha256,
          offSiteTarget: res.record.offSiteTarget,
        },
        null,
        2
      )
    );
  } else if (cmd === 'list') {
    console.log(JSON.stringify(getBackupScheduleSummary(), null, 2));
  } else if (cmd === 'verify') {
    if (!arg1) {
      usage();
      process.exit(1);
    }
    const isId = arg1.startsWith('bak-');
    const res = verifyDatabaseBackup(
      isId ? { backupId: arg1 } : { fileName: arg1 }
    );
    console.log(JSON.stringify(res, null, 2));
    if (!res.valid) process.exit(2);
  } else if (cmd === 'restore') {
    if (!arg1) {
      usage();
      process.exit(1);
    }
    const res = restoreDatabaseFromBackup({
      backupPath: arg1,
      targetDbPath: arg2,
    });
    console.log(JSON.stringify(res, null, 2));
  } else if (cmd === 'health') {
    console.log(JSON.stringify(getDbIntegrityReport(), null, 2));
  } else {
    usage();
    process.exit(cmd ? 1 : 0);
  }
} finally {
  closeDb();
}
