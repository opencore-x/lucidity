import assert from 'node:assert/strict';
import { test } from 'node:test';
import router from './publicInformation.js';

const token = '0123456789abcdef0123456789abcdef';
const tokenVariable = 'CLOUDFLARE_WEB_ANALYTICS_TOKEN';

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
  assert.match(product.headers.get('Content-Security-Policy') ?? '', /connect-src https:\/\/cloudflareinsights\.com;/);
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
