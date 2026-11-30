import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { Hono } from 'hono';
import computerApprovalRouter, { approvalScript } from './computerApproval.js';

const originalKey = process.env.CLERK_PUBLISHABLE_KEY;
before(() => {
  process.env.CLERK_PUBLISHABLE_KEY =
    'pk_test_' + Buffer.from('example.clerk.accounts.dev$').toString('base64');
});
after(() => {
  if (originalKey === undefined) delete process.env.CLERK_PUBLISHABLE_KEY;
  else process.env.CLERK_PUBLISHABLE_KEY = originalKey;
});
const app = new Hono().route('/connect-computer', computerApprovalRouter);

it('moves old API-host approval links to the public domain without caching', async () => {
  const response = await app.request(
    'https://api.lucidity.my/connect-computer',
  );
  assert.equal(response.status, 307);
  assert.equal(
    response.headers.get('Location'),
    'https://lucidity.my/connect-computer',
  );
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
});

it('serves public and local approval pages without a redirect loop', async () => {
  for (const origin of ['https://lucidity.build', 'https://lucidity.my', 'http://localhost:3001']) {
    const response = await app.request(origin + '/connect-computer');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Location'), null);
    assert.match(await response.text(), /Clerk\.mountSignIn/);
  }
});

it('uses the working production sign-in from lucidity.build while Clerk is on lucidity.my', async () => {
  const previousKey = process.env.CLERK_PUBLISHABLE_KEY!;
  process.env.CLERK_PUBLISHABLE_KEY =
    'pk_live_' + Buffer.from('clerk.lucidity.my$').toString('base64');
  try {
    const response = await app.request('https://lucidity.build/connect-computer');
    assert.equal(response.status, 307);
    assert.equal(response.headers.get('Location'), 'https://lucidity.my/connect-computer');
    const page = await app.request(response.headers.get('Location')!);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /https:\/\/clerk\.lucidity\.my/);
  } finally {
    process.env.CLERK_PUBLISHABLE_KEY = previousKey;
  }
});

it('redirects hosted aliases to lucidity.build after the Clerk domain switch', async () => {
  const previousKey = process.env.CLERK_PUBLISHABLE_KEY!;
  process.env.CLERK_PUBLISHABLE_KEY =
    'pk_live_' + Buffer.from('clerk.lucidity.build$').toString('base64');
  try {
    for (const host of ['api.lucidity.build', 'api.lucidity.my', 'lucidity.my', 'www.lucidity.my']) {
      const response = await app.request(`https://${host}/connect-computer`);
      assert.equal(response.status, 307);
      assert.equal(response.headers.get('Location'), 'https://lucidity.build/connect-computer');
    }
    const response = await app.request('https://lucidity.build/connect-computer');
    assert.equal(response.status, 200);
    assert.match(await response.text(), /https:\/\/clerk\.lucidity\.build/);
  } finally {
    process.env.CLERK_PUBLISHABLE_KEY = previousKey;
  }
});

it('includes install, pairing, MCP and update instructions for direct visitors', async () => {
  const response = await app.request('https://lucidity.my/connect-computer');
  const html = await response.text();
  assert.match(html, /id="setup-guide"/);
  assert.match(html, /npm install -g @opencorelabs\/lucidity@latest\nlucidity setup/);
  assert.match(html, /Node\.js 22\.13 or newer/);
  assert.match(html, /Git for Windows/);
  assert.match(html, /includes the code in the link automatically/);
  assert.match(html, /Claude Code or Codex/);
  assert.match(html, /lucidity --deliver stdout/);
  assert.match(html, /windows-tester\/Lucidity-Build-Tester-0\.3\.0-win32-x64\.exe/);
});

for (const [hash, hidden] of [['', false], ['#code=ABCDEF123456', true]] as const) {
  it(`keeps installation guidance ${hidden ? 'hidden during pairing' : 'visible without a pairing code'}`, () => {
    const guide = { hidden: true };
    const downloads = { hidden: true };
    runInNewContext(approvalScript, {
      URLSearchParams,
      location: { hash },
      document: {
        getElementById: (id: string) => {
          if (id === 'setup-guide') return guide;
          if (id === 'desktop-downloads') return downloads;
          return {};
        },
      },
      window: { addEventListener: () => {} },
    });
    assert.equal(guide.hidden, hidden);
    assert.equal(downloads.hidden, hidden);
  });
}
