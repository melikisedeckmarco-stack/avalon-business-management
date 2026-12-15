import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Stage 3H: PWA assets and manifest configuration verification', async () => {
  const publicDir = path.resolve('public');
  assert.ok(fs.existsSync(publicDir), 'public directory must exist');

  // 1. Verify required PWA icon and offline assets exist and are non-empty
  const requiredFiles = [
    'icon.svg',
    'icon-maskable.svg',
    'pwa-192x192.png',
    'pwa-512x512.png',
    'pwa-maskable-512x512.png',
    'apple-touch-icon.png',
    'favicon.ico',
    'offline.html',
  ];

  for (const file of requiredFiles) {
    const fullPath = path.join(publicDir, file);
    assert.ok(fs.existsSync(fullPath), `Asset ${file} must exist in public/`);
    const stat = fs.statSync(fullPath);
    assert.ok(stat.size > 100, `Asset ${file} must not be empty (size=${stat.size})`);
  }

  // 2. Verify PNG headers (8-byte PNG magic header \x89PNG\r\n\x1a\n)
  const pngFiles = [
    'pwa-192x192.png',
    'pwa-512x512.png',
    'pwa-maskable-512x512.png',
    'apple-touch-icon.png',
  ];
  for (const png of pngFiles) {
    const buf = fs.readFileSync(path.join(publicDir, png));
    const isPng =
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a;
    assert.ok(isPng, `File ${png} must have valid PNG magic signature`);
  }

  // 3. Verify index.html head tags
  const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
  assert.ok(indexHtml.includes('theme-color'), 'index.html must specify theme-color');
  assert.ok(indexHtml.includes('#071942'), 'theme-color must be Avalon Royal Blue #071942');
  assert.ok(indexHtml.includes('apple-mobile-web-app-capable'), 'index.html must have apple-mobile-web-app-capable');
  assert.ok(indexHtml.includes('apple-touch-icon.png'), 'index.html must link apple-touch-icon.png');

  // 4. Verify vite.config.ts configuration
  const viteConfig = fs.readFileSync(path.resolve('vite.config.ts'), 'utf8');
  assert.ok(viteConfig.includes('VitePWA'), 'vite.config.ts must import and register VitePWA');
  assert.ok(viteConfig.includes('manifestFilename: \'manifest.webmanifest\''), 'manifestFilename must be manifest.webmanifest');
  assert.ok(viteConfig.includes('navigateFallbackDenylist') && viteConfig.includes('/api/'), 'Workbox must explicitly deny caching /api/* requests');

  // 5. Verify dist build output includes webmanifest and sw
  const distDir = path.resolve('dist');
  assert.ok(fs.existsSync(distDir), 'dist directory must exist after build');
  const manifestPath = path.join(distDir, 'manifest.webmanifest');
  assert.ok(fs.existsSync(manifestPath), 'dist/manifest.webmanifest must exist');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.short_name, 'AVALON');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#071942');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3, 'Manifest must have at least 3 icons');
  const hasMaskable = manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable');
  assert.ok(hasMaskable, 'Manifest must include maskable icon');
  assert.ok(fs.existsSync(path.join(distDir, 'sw.js')), 'dist/sw.js must exist');
  assert.ok(fs.existsSync(path.join(distDir, 'registerSW.js')), 'dist/registerSW.js must exist');
  const builtHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.ok(builtHtml.includes('registerSW.js'), 'dist/index.html must inject registerSW.js');
});

test('Stage 3H: Offline session continuity snapshot sanitization and persistence', async () => {
  const store = new Map<string, string>();
  const mockWindow = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
  (globalThis as unknown as { window: typeof mockWindow }).window = mockWindow;

  const storage = await import('../src/utils/storage.ts');
  const { INITIAL_DEMO_STATE } = await import('../src/data/demoData.ts');
  const { INITIAL_BUSINESS_STATE } = await import('../src/data/businessDemoData.ts');

  storage.saveOfflineSnapshot({
    user: {
      id: 'usr-own-01',
      name: 'Owner Test',
      email: 'owner@test.co.tz',
      title: 'Managing Director & Owner',
      role: 'OWNER',
      moduleAccess: 'BOTH',
      branchId: 'ALL',
      branchName: 'All Branches',
      deviceId: 'DEV-WEB-TEST01',
      demoAccessCode: 'SECRET-CODE-SHOULD-STRIP',
    },
    demoModeAllowed: false,
    serverState: INITIAL_DEMO_STATE,
    businessState: INITIAL_BUSINESS_STATE,
    savedAt: '2026-12-14T12:00:00.000Z',
  });

  const loaded = storage.loadOfflineSnapshot();
  assert.ok(loaded, 'Snapshot should load from localStorage');
  assert.equal(loaded.user.id, 'usr-own-01');
  assert.equal(loaded.demoModeAllowed, false);
  assert.equal((loaded.user as { demoAccessCode?: string }).demoAccessCode, undefined, 'Secrets/demoAccessCode must be stripped');
  assert.equal(loaded.serverState?.branches.length, 0, 'Demo branches are purged when demoModeAllowed is false');
  assert.equal(loaded.businessState?.businesses.length, 0, 'Demo businesses are purged when demoModeAllowed is false');

  storage.saveCachedRuntimeMode({ demoModeAllowed: false, bootstrapRequired: false });
  const mode = storage.loadCachedRuntimeMode();
  assert.deepEqual(mode, { demoModeAllowed: false, bootstrapRequired: false });

  storage.clearOfflineSnapshot();
  assert.equal(storage.loadOfflineSnapshot(), null, 'Snapshot must clear cleanly on logout/401');
});

