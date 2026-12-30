import assert from 'node:assert/strict';
import { test } from 'node:test';
import router from './publicInformation.js';
import { refreshLatestInstallers, resetInstallersForTest } from './desktopDownloads.js';

const token = '0123456789abcdef0123456789abcdef';
const tokenVariable = 'CLOUDFLARE_WEB_ANALYTICS_TOKEN';

test('legacy homepages permanently redirect to the product homepage and preserve query parameters', async () => {
  for (const host of ['lucidity.my', 'www.lucidity.my']) {
    const response = await router.request(`https://${host}/?utm_source=docs%20link`);
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('Location'), 'https://lucidity.build/?utm_source=docs%20link');
  }
});

test('API roots still serve health and the legacy redirect only matches the homepage', async () => {
  for (const host of ['api.lucidity.build', 'api.lucidity.my', 'localhost:3001']) {
    const response = await router.request(`http://${host}/`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  }
  const legacyInfo = await router.request('https://lucidity.my/privacy');
  assert.equal(legacyInfo.status, 200);
  assert.equal(legacyInfo.headers.get('Location'), null);
});

test('changelog is public and has stable release anchors and a current update path', async () => {
  const response = await router.request('https://lucidity.build/changelog');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control') ?? '', /^public,/);
  const html = await response.text();
  assert.match(html, /<link rel="canonical" href="https:\/\/lucidity\.build\/changelog"/);
  assert.match(html, /href="#update">Get updates/);
  assert.match(html, /<aside id="update"[^>]+aria-labelledby="update-heading"/);
  assert.match(html, /<article class="release-entry" id="2026-12-26"/);
  assert.match(html, /href="#2026-12-26"[^>]*>\s*<time datetime="2026-12-26">December 26, 2026<\/time>/);
  assert.match(html, /<article class="release-entry" id="2026-12-22"/);
  assert.equal(html.match(/id="update"/g)?.length, 1);
  const homepage = await (await router.request('/about')).text();
  assert.match(homepage, /href="\/changelog">Changelog/);
  assert.match(homepage, /id="desktop-downloads"/);

  const policy = response.headers.get('Content-Security-Policy') ?? '';
  assert.match(policy, /default-src 'none'/);
  const nonce = policy.match(/style-src 'nonce-([^']+)'/)?.[1];
  assert.ok(nonce && html.includes(`<style nonce="${nonce}">`));
  assert.doesNotMatch(html, /<script|\{\{assets\}\}/);
});

test('changelog keeps the Desktop notes and the npm and mobile channels distinct', async () => {
  const html = await (await router.request('/changelog')).text();
  assert.match(html, /Desktop 0\.7\.0 release notes/);
  assert.doesNotMatch(html, /Coming soon/);
  assert.match(html, /CLI &amp; daemon <span>0\.19\.0<\/span><\/h4>\s*<p>Available on npm<\/p>/);
  assert.match(html, /<code>npm install -g @opencorelabs\/lucidity@0\.19\.0<\/code>/);
  assert.match(html, /Mobile <span>0\.25\.0<\/span><\/h4>\s*<p>TestFlight and Google Play internal testing only<\/p>/);
  assert.match(html, /href="\/early-access">Join the mobile preview/);
  assert.doesNotMatch(html, /href="[^"]*(?:testflight\.apple\.com|play\.google\.com)/);
});

test('changelog shows exact installer versions before, during and after a staggered Desktop rollout', async (t) => {
  const original = process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED;
  t.after(() => {
    if (original === undefined) delete process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED;
    else process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED = original;
    resetInstallersForTest();
  });
  process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED = '1';
  const releases = 'https://github.com/opencore-x/lucidity/releases';
  const releaseBase = (version: string) => version === '0.7.0'
    ? 'https://github.com/opencore-x/lucidity-releases/releases' : releases;
  const macUrl = (version: string, arch: string) => `${releaseBase(version)}/download/desktop-v${version}/Lucidity-Code-${version}-darwin-${arch}.dmg`;
  const windowsName = (version: string) => `Lucidity-Build-${version}-windows-x64.exe`;
  const refresh = (macVersion: string, windowsVersion?: string) => refreshLatestInstallers(async url => {
    if (url === `${releases}/latest/download/downloads.json`) {
      return Response.json({ tag: `desktop-v${macVersion}`, version: macVersion, downloads: ['arm64', 'x64'].map(arch => ({ platform: 'macos', arch, url: macUrl(macVersion, arch) })) });
    }
    assert.equal(url, `${releases}/download/windows-tester/tester-win32-x64.yml`);
    return windowsVersion ? new Response(`version: ${windowsVersion}\npath: ${windowsName(windowsVersion)}\n`) : new Response(null, { status: 404 });
  });
  const page = async () => (await router.request('/changelog')).text();
  const assertInstallers = (html: string, mac: string, windows: string) => {
    assert.ok(html.includes(`<strong>Mac</strong> <span>${mac}</span>`));
    assert.ok(html.includes(`href="${macUrl(mac, 'arm64')}">Mac (Apple silicon)`));
    assert.ok(html.includes(`href="${macUrl(mac, 'x64')}">Mac (Intel)`));
    assert.ok(html.includes(`<strong>Windows tester</strong> <span>${windows}</span>`));
    assert.ok(html.includes(`href="${releaseBase(windows)}/download/windows-tester/${windowsName(windows)}" aria-describedby="changelog-windows-warning"`));
    assert.match(html, /id="changelog-windows-warning">Unsigned preview/);
  };

  assertInstallers(await page(), '0.7.0', '0.7.0');
  await refresh('0.8.0', '0.8.0');
  const before = await page();
  assertInstallers(before, '0.8.0', '0.8.0');
  assert.doesNotMatch(before, /href="[^"]*0\.9\.0/);
  await refresh('0.9.0');
  assertInstallers(await page(), '0.9.0', '0.8.0');
  await refresh('0.9.0', '0.9.0');
  assertInstallers(await page(), '0.9.0', '0.9.0');

  delete process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED;
  const gated = await page();
  assert.doesNotMatch(gated, /\.dmg|Mac \(Intel\)/);
  assert.ok(gated.includes(windowsName('0.9.0')));
});

test('early access is public, shares durable signup, and keeps volunteering optional', async () => {
  const response = await router.request('https://lucidity.build/early-access');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /rel="canonical" href="https:\/\/lucidity.build\/early-access"/);
  assert.match(html, /fetch\('\/early-preview'/);
  assert.match(html, /name="willingToTest"\s*\/>/);
  assert.doesNotMatch(html, /name="willingToTest"[^>]*(required|checked)/);
  assert.match(html, /Joining the list doesn’t send an invitation immediately/);
  assert.equal(html.match(/id="preview-form"/g)?.length, 1);
  for (const platform of ['iOS', 'iPadOS', 'Android', 'watchOS']) {
    assert.ok(html.includes(`value="${platform}"`));
  }
  assert.doesNotMatch(html, /\{\{|data-cf-beacon/);
  const policy = response.headers.get('Content-Security-Policy')!;
  assert.match(policy, /connect-src 'self'/);
  const nonce = policy.match(/'nonce-([^']+)'/)![1];
  assert.ok(html.includes(`<script nonce="${nonce}">`));
  const homepage = await (await router.request('/about')).text();
  assert.ok(homepage.includes('href="/early-access"'));
  assert.ok(homepage.includes('name="willingToTest"'));
});

test('website font is served from the release assets with the correct type', async () => {
  const response = await router.request('/assets/geist.woff2');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'font/woff2');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString(), 'wOF2');
  const page = await router.request('/privacy');
  assert.match(page.headers.get('Content-Security-Policy') ?? '', /font-src 'self'/);
});

test('shows the Windows preview and keeps draft Mac downloads off the product page', async (t) => {
  const original = process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED;
  t.after(() => {
    if (original === undefined) delete process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED;
    else process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED = original;
  });

  delete process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED;
  const preview = await router.request('https://lucidity.build/about');
  const html = await preview.text();
  assert.match(html, /id="desktop-downloads"/);
  assert.match(html, /windows-tester\/Lucidity-Build-0\.7\.0-windows-x64\.exe/);
  assert.match(html, /The Windows preview is unsigned/);
  assert.doesNotMatch(html, /\.dmg/);
  assert.doesNotMatch(html, /<dialog|data-mac-download aria-haspopup/);

  process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED = '1';
  const published = await router.request('https://lucidity.build/about');
  const publishedHtml = await published.text();
  for (const arch of ['arm64', 'x64']) {
    assert.ok(publishedHtml.includes(`/desktop-v0.7.0/Lucidity-Code-0.7.0-darwin-${arch}.dmg`));
  }
  assert.equal(publishedHtml.match(/<dialog id="mac-download-dialog"/g)?.length, 1);
  const nonce = published.headers.get('Content-Security-Policy')!.match(/'nonce-([^']+)'/)![1];
  assert.ok(publishedHtml.includes(`<script nonce="${nonce}">`));
  assert.ok(publishedHtml.includes('class="mac-download-fallback"'));
});

test('Cloudflare Web Analytics only runs on the .build product page with a valid site token', async (t) => {
  const originalToken = process.env[tokenVariable];
  t.after(() => {
    if (originalToken === undefined) delete process.env[tokenVariable];
    else process.env[tokenVariable] = originalToken;
  });

  process.env[tokenVariable] = token;
  const product = await router.request('https://lucidity.build/about');
  assert.equal(product.status, 200);
  assert.match(product.headers.get('Content-Security-Policy') ?? '', /script-src [^;]*https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js;/);
  assert.match(product.headers.get('Content-Security-Policy') ?? '', /connect-src 'self' https:\/\/cloudflareinsights\.com;/);
  const html = await product.text();
  assert.match(html, /content="strict-origin"/);
  assert.equal(html.match(/data-cf-beacon/g)?.length, 1);
  assert.ok(html.includes(`data-cf-beacon='{"token":"${token}","spa":false}'`));

  for (const url of ['https://lucidity.my/about', 'https://api.lucidity.build/about', 'https://lucidity.build/privacy', 'https://lucidity.build/terms']) {
    const page = await router.request(url);
    assert.equal(page.status, 200);
    assert.doesNotMatch(page.headers.get('Content-Security-Policy') ?? '', /cloudflareinsights/);
    assert.doesNotMatch(await page.text(), /data-cf-beacon/);
  }

  for (const invalidToken of [undefined, '"><script>alert(1)</script>']) {
    if (invalidToken === undefined) delete process.env[tokenVariable];
    else process.env[tokenVariable] = invalidToken;
    const page = await router.request('https://lucidity.build/about');
    assert.doesNotMatch(page.headers.get('Content-Security-Policy') ?? '', /cloudflareinsights/);
    const untracked = await page.text();
    assert.doesNotMatch(untracked, /data-cf-beacon|alert\(1\)/);
    assert.match(untracked, /content="no-referrer"/);
  }
});


test('production homepage serves the approved assets and a real signup without prototype labels', async () => {
  const response = await router.request('https://lucidity.build/about');
  const html = await response.text();
  assert.match(html, /Plan the work\./);
  assert.match(html, /Lead a team of agents\./);
  assert.match(html, /ENTERPRISE[^<]*UPCOMING<\/p>\s*<h2>Account Lock<\/h2>/);
  assert.doesNotMatch(html, /Steer or queue/i);
  assert.match(html, /Build with context\./);
  assert.match(html, /fetch\('\/early-preview'/);
  assert.match(html, /rel="canonical" href="https:\/\/lucidity.build\/"/);
  assert.doesNotMatch(html, /Design study|noindex|prototype.js|No email was saved|\{\{/);
  assert.match(response.headers.get('Content-Security-Policy')!, /connect-src 'self'/);
  for (const [file, type] of [['desktop-app.png', 'image/png'], ['lucidity-mark-chalk.svg', 'image/svg+xml'], ['lucidity-wordmark-chalk.svg', 'image/svg+xml'], ['geist-mono.woff2', 'font/woff2']]) {
    const asset = await router.request(`/assets/website/${file}`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('Content-Type'), type);
    assert.ok((await asset.arrayBuffer()).byteLength > 500);
  }
  for (const file of ['index.html', 'preview.js', 'styles.css', '../publicInformation.ts']) {
    assert.equal((await router.request(`/assets/website/${file}`)).status, 404);
  }
});
