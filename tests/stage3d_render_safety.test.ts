import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import {
  closeDb,
  isManagedCloudRunDeploy,
  pingDatabase,
  resolveDbPath,
} from '../src/db/sqliteStore.ts';
import { validateStartupSecurityConfig } from '../src/server/authSecurity.ts';
import { resolveBackupDir } from '../src/server/backupManager.ts';

const REPO_ROOT = process.cwd();
const DEV_SERVER_URL = 'http://127.0.0.1:3000';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not allocate free port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

function runProdStartupExpectFailure(
  envOverrides: Record<string, string | undefined>,
  expectedPattern: RegExp
): void {
  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) cleanEnv[k] = v;
  }
  cleanEnv.NODE_ENV = 'production';
  cleanEnv.PORT = '0';
  cleanEnv.AVALON_BACKUP_INTERVAL_MS = '0';
  delete cleanEnv.AVALON_PERSISTENT_ROOT;
  delete cleanEnv.AVALON_DB_PATH;
  delete cleanEnv.AVALON_BACKUP_DIR;
  delete cleanEnv.AVALON_SESSION_SECRET;
  delete cleanEnv.AVALON_BACKUP_ENCRYPTION_KEY;
  delete cleanEnv.AVALON_ALLOW_UNENCRYPTED_BACKUP;

  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete cleanEnv[k];
    else cleanEnv[k] = v;
  }

  const res = spawnSync(process.execPath, ['server.ts'], {
    cwd: REPO_ROOT,
    env: cleanEnv,
    encoding: 'utf8',
    timeout: 10_000,
  });

  assert.notEqual(res.status, 0, 'Expected production startup to fail');
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
  assert.match(combined, expectedPattern);

  for (const secretCandidate of [
    envOverrides.AVALON_SESSION_SECRET,
    envOverrides.AVALON_BACKUP_ENCRYPTION_KEY,
  ]) {
    if (secretCandidate && secretCandidate.length >= 8) {
      assert.equal(
        combined.includes(secretCandidate),
        false,
        'Secrets must never be logged to stdout/stderr'
      );
    }
  }
}

test('Stage 3D.1: Live dev server /api/health returns 200 JSON and unknown /api/* returns 404 JSON', async () => {
  const healthRes = await fetch(`${DEV_SERVER_URL}/api/health`);
  assert.equal(healthRes.status, 200);
  const contentType = healthRes.headers.get('content-type') || '';
  assert.match(contentType, /application\/json/i);
  const healthBody = (await healthRes.json()) as {
    ok?: boolean;
    status?: string;
    database?: string;
    timestamp?: string;
  };
  assert.equal(healthBody.ok, true);
  assert.equal(healthBody.status, 'healthy');
  assert.equal(healthBody.database, 'connected');
  assert.ok(healthBody.timestamp);
  const serialized = JSON.stringify(healthBody);
  assert.equal(/\.sqlite|\/var\/data|secret|stack/i.test(serialized), false);

  const notFoundRes = await fetch(`${DEV_SERVER_URL}/api/nonexistent-stage3d-route`);
  assert.equal(notFoundRes.status, 404);
  assert.match(notFoundRes.headers.get('content-type') || '', /application\/json/i);
  const notFoundBody = (await notFoundRes.json()) as { error?: string };
  assert.equal(notFoundBody.error, 'API endpoint not found.');
});

test('Stage 3D.2: Production startup rejects missing/weak secrets and unsafe storage paths', () => {
  const validSecret = crypto.randomBytes(24).toString('hex'); // 48 chars
  const validBackupKey = crypto.randomBytes(24).toString('hex'); // 48 chars

  // 1. Session & backup encryption key enforcement
  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: undefined,
      AVALON_BACKUP_ENCRYPTION_KEY: validBackupKey,
      AVALON_DB_PATH: '/var/data/avalon.sqlite',
      AVALON_BACKUP_DIR: '/var/data/backups',
    },
    /AVALON_SESSION_SECRET/
  );

  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: 'too-short',
      AVALON_BACKUP_ENCRYPTION_KEY: validBackupKey,
      AVALON_DB_PATH: '/var/data/avalon.sqlite',
      AVALON_BACKUP_DIR: '/var/data/backups',
    },
    /AVALON_SESSION_SECRET.*32 characters/
  );

  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: validSecret,
      AVALON_BACKUP_ENCRYPTION_KEY: undefined,
      AVALON_DB_PATH: '/var/data/avalon.sqlite',
      AVALON_BACKUP_DIR: '/var/data/backups',
    },
    /AVALON_BACKUP_ENCRYPTION_KEY/
  );

  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: validSecret,
      AVALON_BACKUP_ENCRYPTION_KEY: undefined,
      AVALON_ALLOW_UNENCRYPTED_BACKUP: 'true',
      AVALON_DB_PATH: '/var/data/avalon.sqlite',
      AVALON_BACKUP_DIR: '/var/data/backups',
    },
    /AVALON_BACKUP_ENCRYPTION_KEY/
  );

  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: validSecret,
      AVALON_BACKUP_ENCRYPTION_KEY: 'too-short-key',
      AVALON_DB_PATH: '/var/data/avalon.sqlite',
      AVALON_BACKUP_DIR: '/var/data/backups',
    },
    /AVALON_BACKUP_ENCRYPTION_KEY.*32 characters/
  );

  // 2. Persistent storage enforcement against default /var/data root
  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: validSecret,
      AVALON_BACKUP_ENCRYPTION_KEY: validBackupKey,
      AVALON_DB_PATH: undefined,
      AVALON_BACKUP_DIR: '/var/data/backups',
    },
    /AVALON_DB_PATH is required/
  );

  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: validSecret,
      AVALON_BACKUP_ENCRYPTION_KEY: validBackupKey,
      AVALON_DB_PATH: './data/avalon.sqlite',
      AVALON_BACKUP_DIR: '/var/data/backups',
    },
    /AVALON_DB_PATH must be an absolute path/
  );

  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: validSecret,
      AVALON_BACKUP_ENCRYPTION_KEY: validBackupKey,
      AVALON_DB_PATH: '/tmp/ephemeral-avalon.sqlite',
      AVALON_BACKUP_DIR: '/var/data/backups',
    },
    /AVALON_DB_PATH must reside inside the configured persistent storage root/
  );

  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: validSecret,
      AVALON_BACKUP_ENCRYPTION_KEY: validBackupKey,
      AVALON_DB_PATH: '/var/data/avalon.sqlite',
      AVALON_BACKUP_DIR: undefined,
    },
    /AVALON_BACKUP_DIR is required/
  );

  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: validSecret,
      AVALON_BACKUP_ENCRYPTION_KEY: validBackupKey,
      AVALON_DB_PATH: '/var/data/avalon.sqlite',
      AVALON_BACKUP_DIR: './data/backups',
    },
    /AVALON_BACKUP_DIR must be an absolute path/
  );

  runProdStartupExpectFailure(
    {
      AVALON_SESSION_SECRET: validSecret,
      AVALON_BACKUP_ENCRYPTION_KEY: validBackupKey,
      AVALON_DB_PATH: '/var/data/avalon.sqlite',
      AVALON_BACKUP_DIR: '/tmp/ephemeral-backups',
    },
    /AVALON_BACKUP_DIR must reside inside the configured persistent storage root/
  );
});

test('Stage 3D.3: Real NODE_ENV=production node server.ts boots cleanly, serves dist/, and enforces /api/health & 404', async () => {
  assert.ok(
    fs.existsSync(path.join(REPO_ROOT, 'dist', 'index.html')),
    'dist/index.html must exist (run npm run build first)'
  );

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-s3d-prod-'));
  const dbPath = path.join(tmpRoot, 'avalon.sqlite');
  const backupDir = path.join(tmpRoot, 'backups');
  const port = await getFreePort();
  const sessionSecret = crypto.randomBytes(24).toString('hex');
  const backupKey = crypto.randomBytes(24).toString('hex');

  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) cleanEnv[k] = v;
  }
  cleanEnv.NODE_ENV = 'production';
  cleanEnv.PORT = String(port);
  cleanEnv.AVALON_PERSISTENT_ROOT = tmpRoot;
  cleanEnv.AVALON_DB_PATH = dbPath;
  cleanEnv.AVALON_BACKUP_DIR = backupDir;
  cleanEnv.AVALON_SESSION_SECRET = sessionSecret;
  cleanEnv.AVALON_BACKUP_ENCRYPTION_KEY = backupKey;
  cleanEnv.AVALON_BACKUP_INTERVAL_MS = '0';

  const child = spawn(process.execPath, ['server.ts'], {
    cwd: REPO_ROOT,
    env: cleanEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(
          `Production child exited prematurely (${child.exitCode}): ${stdout}\n${stderr}`
        );
      }
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.status === 200) {
          ready = true;
          break;
        }
      } catch {
        // Server still starting
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, `Timed out waiting for production server: ${stdout}\n${stderr}`);

    // 1. Healthy DB JSON
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      ok?: boolean;
      status?: string;
      database?: string;
    };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.database, 'connected');

    // 2. Runtime mode disables demo login in production
    const modeRes = await fetch(`${baseUrl}/api/auth/runtime-mode`);
    assert.equal(modeRes.status, 200);
    const modeJson = (await modeRes.json()) as {
      productionMode?: boolean;
      demoModeAllowed?: boolean;
    };
    assert.equal(modeJson.productionMode, true);
    assert.equal(modeJson.demoModeAllowed, false);

    // 3. Unknown /api route returns JSON 404 instead of SPA HTML
    const api404 = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(api404.status, 404);
    assert.match(api404.headers.get('content-type') || '', /application\/json/i);
    const api404Json = (await api404.json()) as { error?: string };
    assert.equal(api404Json.error, 'API endpoint not found.');

    // 4. SPA root serves dist/index.html
    const spaRes = await fetch(`${baseUrl}/`);
    assert.equal(spaRes.status, 200);
    assert.match(spaRes.headers.get('content-type') || '', /text\/html/i);

    // 5. Verify SQLite file was created inside tmpRoot and secrets never logged
    assert.ok(fs.existsSync(dbPath));
    assert.equal(`${stdout}\n${stderr}`.includes(sessionSecret), false);
    assert.equal(`${stdout}\n${stderr}`.includes(backupKey), false);
  } finally {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        resolve();
      }, 2000);
    });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Stage 3D.4: Health endpoint returns HTTP 503 JSON without leaks when SQLite fails', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-s3d-503-'));
  const badDbPath = path.join(tmpDir, 'corrupted.sqlite');
  fs.writeFileSync(badDbPath, 'CORRUPTED_NOT_A_VALID_SQLITE_FILE');

  const prevDbPath = process.env.AVALON_DB_PATH;
  process.env.AVALON_DB_PATH = badDbPath;

  const app = express();
  app.get('/api/health', (_req, res) => {
    try {
      const dbOk = pingDatabase();
      if (!dbOk) {
        res.status(503).json({
          ok: false,
          status: 'unavailable',
          database: 'unavailable',
        });
        return;
      }
      res.status(200).json({
        ok: true,
        status: 'healthy',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        ok: false,
        status: 'unavailable',
        database: 'unavailable',
      });
    }
  });

  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    closeDb();
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
    assert.equal(res.status, 503);
    assert.match(res.headers.get('content-type') || '', /application\/json/i);
    const body = (await res.json()) as {
      ok?: boolean;
      status?: string;
      database?: string;
    };
    assert.deepEqual(body, {
      ok: false,
      status: 'unavailable',
      database: 'unavailable',
    });
    assert.equal(JSON.stringify(body).includes(badDbPath), false);
  } finally {
    closeDb();
    server.close();
    if (prevDbPath === undefined) delete process.env.AVALON_DB_PATH;
    else process.env.AVALON_DB_PATH = prevDbPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 3D.5: Node 22 LTS pinning, package-lock consistency & render.yaml structure', () => {
  const major = Number(process.versions.node.split('.')[0]);
  assert.equal(major, 22, `Expected Node 22 LTS runtime, got ${process.versions.node}`);

  const pkg = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')
  ) as {
    engines?: { node?: string };
    scripts?: Record<string, string>;
  };
  assert.equal(pkg.engines?.node, '>=22.18.0 <23.0.0');
  assert.equal(pkg.scripts?.start, 'node server.ts');
  assert.equal(pkg.scripts?.build, 'vite build');

  const nodeVersion = fs
    .readFileSync(path.join(REPO_ROOT, '.node-version'), 'utf8')
    .trim();
  assert.match(nodeVersion, /^22\./);
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'package-lock.json')));

  const renderYaml = fs.readFileSync(path.join(REPO_ROOT, 'render.yaml'), 'utf8');
  assert.match(renderYaml, /\bruntime:\s*node\b/);
  assert.match(renderYaml, /\bnumInstances:\s*1\b/);
  assert.match(
    renderYaml,
    /\bbuildCommand:\s*npm ci --include=dev && npm run build\b/
  );
  assert.match(renderYaml, /\bstartCommand:\s*npm run start\b/);
  assert.match(renderYaml, /\bhealthCheckPath:\s*\/api\/health\b/);
  assert.match(renderYaml, /\bmountPath:\s*\/var\/data\b/);
  assert.match(renderYaml, /\bvalue:\s*\/var\/data\/avalon\.sqlite\b/);
  assert.match(renderYaml, /\bvalue:\s*\/var\/data\/backups\b/);
  assert.match(renderYaml, /\bkey:\s*AVALON_SESSION_SECRET\b/);
  assert.match(renderYaml, /\bkey:\s*AVALON_BACKUP_ENCRYPTION_KEY\b/);
  assert.equal(/\bkey:\s*PORT\b/.test(renderYaml), false, 'Do not hardcode PORT in render.yaml');
});

test('Stage 3D.6: Managed Cloud Run production deploy starts without pre-set AVALON_* secrets or /var/data disk', () => {
  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    K_SERVICE: process.env.K_SERVICE,
    RENDER: process.env.RENDER,
    AVALON_STRICT_PRODUCTION: process.env.AVALON_STRICT_PRODUCTION,
    AVALON_SESSION_SECRET: process.env.AVALON_SESSION_SECRET,
    AVALON_BACKUP_ENCRYPTION_KEY: process.env.AVALON_BACKUP_ENCRYPTION_KEY,
    AVALON_DB_PATH: process.env.AVALON_DB_PATH,
    AVALON_BACKUP_DIR: process.env.AVALON_BACKUP_DIR,
    AVALON_PERSISTENT_ROOT: process.env.AVALON_PERSISTENT_ROOT,
  };

  try {
    process.env.NODE_ENV = 'production';
    process.env.K_SERVICE = 'ais-pre-u66tza4kseayfs57hbc5bh';
    delete process.env.RENDER;
    delete process.env.AVALON_STRICT_PRODUCTION;
    delete process.env.AVALON_SESSION_SECRET;
    delete process.env.AVALON_BACKUP_ENCRYPTION_KEY;
    delete process.env.AVALON_DB_PATH;
    delete process.env.AVALON_BACKUP_DIR;
    delete process.env.AVALON_PERSISTENT_ROOT;

    assert.equal(isManagedCloudRunDeploy(), true);
    assert.doesNotThrow(() => validateStartupSecurityConfig());
    const dbPath = resolveDbPath();
    const backupDir = resolveBackupDir();
    assert.ok(path.isAbsolute(dbPath));
    assert.ok(path.isAbsolute(backupDir));

    // When RENDER=true, strict production requirements remain strictly enforced
    process.env.RENDER = 'true';
    assert.equal(isManagedCloudRunDeploy(), false);
    assert.throws(() => validateStartupSecurityConfig(), /AVALON_SESSION_SECRET/);
    assert.throws(() => resolveDbPath(), /AVALON_DB_PATH is required/);
    assert.throws(() => resolveBackupDir(), /AVALON_BACKUP_DIR is required/);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
