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
});
