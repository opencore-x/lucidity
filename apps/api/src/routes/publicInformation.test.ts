import assert from 'node:assert/strict';
import { test } from 'node:test';
import router from './publicInformation.js';

const token = '0123456789abcdef0123456789abcdef';
const tokenVariable = 'CLOUDFLARE_WEB_ANALYTICS_TOKEN';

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
  assert.match(html, /windows-tester\/Lucidity-Build-0\.5\.1-windows-x64\.exe/);
  assert.match(html, /The Windows preview is unsigned/);
  assert.doesNotMatch(html, /\.dmg/);
  assert.doesNotMatch(html, /<dialog|data-mac-download aria-haspopup/);

  process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED = '1';
  const published = await router.request('https://lucidity.build/about');
  const publishedHtml = await published.text();
  for (const arch of ['arm64', 'x64']) {
    assert.ok(publishedHtml.includes(`/desktop-v0.5.1/Lucidity-Code-0.5.1-darwin-${arch}.dmg`));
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
