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
  assert.match(html, /adds Lucidity to Claude Code and Codex/);
  assert.match(html, /lucidity --deliver stdout/);
  assert.ok(html.includes('https://github.com/opencore-x/lucidity-releases/releases/download/windows-tester/Lucidity-Build-0.7.0-windows-x64.exe'));
});

for (const [hash, hidden] of [['', false], ['#code=ABCDEF123456', true]] as const) {
  it(`keeps installation guidance ${hidden ? 'hidden during pairing' : 'visible without a pairing code'}`, () => {
    const guide = { hidden: true };
    const downloads = { hidden: true };
    runInNewContext(approvalScript, {
      URLSearchParams,
      location: { hash, pathname: '/connect-computer' },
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

it('serves the signup, sign-out and OAuth return pages under the same browser restrictions', async () => {
  for (const path of ['/sign-up', '/sign-out', '/return']) {
    const alias = await app.request('https://api.lucidity.my/connect-computer' + path);
    assert.equal(alias.headers.get('Location'), 'https://lucidity.my/connect-computer' + path);
    const response = await app.request(alias.headers.get('Location')!);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
    const policy = response.headers.get('Content-Security-Policy')!;
    assert.match(policy, /frame-ancestors 'none'; base-uri 'none'; form-action 'self'/);
    assert.match(await response.text(), /<script nonce="[^"]+" defer crossorigin="anonymous" data-clerk-publishable-key=/);
  }
});

class Element {
  textContent = '';
  hidden = false;
  disabled = false;
  href?: string;
  onclick?: () => unknown;
  private children = new Map<string, Element>();
  private html = '';
  get innerHTML() { return this.html; }
  set innerHTML(value: string) { this.html = value; this.children.clear(); }
  focus() {}
  append(child: Element) { this.children.set(String(this.children.size), child); }
  querySelector(selector: string) {
    const exists = selector.startsWith('#') ? this.html.includes('id="' + selector.slice(1) + '"')
      : selector === '.manage' ? this.html.includes('class="manage"')
      : this.html.includes('<' + selector);
    if (!exists) return null;
    if (!this.children.has(selector)) this.children.set(selector, new Element());
    return this.children.get(selector)!;
  }
  querySelectorAll() { return [...this.children.values()]; }
}

const pairingCode = 'ABCDEF012345ABCDEF012345';
const settle = () => new Promise(resolve => setImmediate(resolve));
const reply = (body: unknown, status = 200) => Response.json(body, {status});

function browser({
  pathname = '/connect-computer', hash = '', search = '', storage = new Map<string, string>(),
  principal, fetch: fetchRequest = () => reply([]),
}: {
  pathname?: string; hash?: string; search?: string; storage?: Map<string, string>; principal?: string;
  fetch?: (path: string, init: RequestInit) => Response | Promise<Response>;
} = {}) {
  const elements = new Map<string, Element>();
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id)!;
  };
  const origin = 'https://lucidity.build';
  const auth = (name?: string, id = name) => name ? {
    user: { id: name, primaryEmailAddress: { emailAddress: name + '@example.test' } },
    session: { id, status: 'active', user: { id: name, primaryEmailAddress: { emailAddress: name + '@example.test' } },
      getToken: async () => 'session-' + id },
  } : { user: null, session: null };
  const navigation: string[] = [], mounts: {routing: string; forceRedirectUrl: string; signUpForceRedirectUrl: string; signUpUrl: string}[] = [];
  const signUps: {routing: string; forceRedirectUrl: string; signInForceRedirectUrl: string; signInUrl: string}[] = [];
  const logout: {redirectUrl: string}[] = [];
  let onAccountChange: () => void;
  let failLoad = false, failLogout = false;
  let unmounts = 0;
  const Clerk = {
    ...auth(principal),
    async load() { if (failLoad) throw new Error('network unavailable'); },
    addListener(listener: () => void) { onAccountChange = listener; },
    mountSignIn(_: Element, options: typeof mounts[number]) { mounts.push(options); },
    unmountSignIn() { unmounts++; },
    mountSignUp(_: Element, options: typeof signUps[number]) { signUps.push(options); },
    unmountSignUp() { unmounts++; },
    async signOut(options: typeof logout[number]) {
      logout.push(options);
      if (failLogout) throw new Error('network unavailable');
      Object.assign(this, auth());
      onAccountChange();
      navigation.push(options.redirectUrl);
    },
  };
  const pageEvents = new Map<string, (event?: unknown) => unknown>();
  runInNewContext(approvalScript, {
    AbortController, URLSearchParams, Clerk,
    location: { pathname, hash, search, origin, assign: (url: string) => navigation.push(url), reload: () => navigation.push('reload') },
    history: { replaceState: (_: unknown, _title: string, url: string) => navigation.push(url) },
    sessionStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage), removeItem: storage.delete.bind(storage) },
    fetch: fetchRequest,
    document: { getElementById: element, createElement: () => new Element() },
    window: { Clerk, addEventListener: (name: string, cb: () => void) => pageEvents.set(name, cb) },
  });
  return {
    element, navigation, mounts, signUps, logout, storage,
    get unmounts() { return unmounts; },
    load: async () => { await pageEvents.get('load')!(); await settle(); },
    setAccount: async (name?: string, id?: string, status = 'active', includeUser = true) => {
      Object.assign(Clerk, auth(name, id));
      if (Clerk.session) Clerk.session.status = status;
      if (!includeUser) Clerk.user = null;
      onAccountChange();
      await settle();
    },
    setSessionStatus: async (status: string) => { Clerk.session!.status = status; onAccountChange(); await settle(); },
    setUserOnly: async (name: string) => { Clerk.user = auth(name).user; Clerk.session = null; onAccountChange(); await settle(); },
    failLoad: () => { failLoad = true; },
    failLogout: () => { failLogout = true; },
  };
}

it('shows sign-in on the public page and offers a reload when Clerk fails', async () => {
  const fresh = browser();
  await fresh.load();
  assert.equal(fresh.element('body').innerHTML, '', 'Clerk owns the only authentication heading');
  assert.match(fresh.element('auth-help').innerHTML, /<details>/);
  assert.equal(fresh.mounts[0]?.routing, 'virtual');
  assert.equal(fresh.mounts[0]?.signUpUrl, '/connect-computer/sign-up');
  assert.equal(fresh.element('account').hidden, true);
  assert.equal(fresh.mounts[0]?.forceRedirectUrl, 'https://lucidity.build/connect-computer');
  const failed = browser();
  failed.failLoad();
  await failed.load();
  assert.match(failed.element('body').innerHTML, /Sign-in couldn’t load/);
  failed.element('body').querySelector('#reload')!.onclick!();
  assert.deepEqual(failed.navigation, ['reload']);
});

it('shows the signed-in account and requires a separate click on the sign-out page', async () => {
  const management = browser({principal: 'alice', fetch: () => reply([{id: 'test', name: 'Fixture computer', createdAt: '2026-12-02'}])});
  await management.load();
  assert.match(management.element('body').innerHTML, /Connected computers/);
  assert.match(management.element('body').querySelector('.manage')!.querySelectorAll()[0]!.innerHTML, /Fixture computer/);
  assert.equal(management.element('account-identity').textContent, 'Signed in as alice@example.test');
  management.element('open-sign-out').onclick!();
  assert.deepEqual(management.navigation, ['/connect-computer/sign-out']);
  assert.deepEqual(management.logout, []);

  const signOut = browser({principal: 'alice', pathname: '/connect-computer/sign-out', fetch: () => assert.fail('No computer calls during sign-out')});
  await signOut.load();
  assert.match(signOut.element('body').innerHTML, /Sign out of this browser/);
  assert.equal(signOut.logout.length, 0);
  signOut.element('body').querySelector('#confirm-sign-out')!.onclick!();
  await settle();
  assert.equal(signOut.element('account').hidden, true);
  assert.equal(signOut.logout[0]?.redirectUrl, 'https://lucidity.build/connect-computer');
});

it('keeps the unexpired code through account switching and sends it only in the pairing request body', async () => {
  const inspected = (name: string) => reply({name, code: pairingCode});
  let finishOld!: (response: Response) => void;
  const alice = browser({principal: 'alice', hash: '#code=' + pairingCode, fetch: () => new Promise(resolve => { finishOld = resolve; })});
  await alice.load();
  alice.element('switch-account').onclick!();
  await settle();
  finishOld(inspected('Alice’s old response'));
  await settle();
  assert.equal(alice.element('account-identity').textContent, '');
  assert.equal(alice.element('body').querySelector('#approve'), null);
  assert.equal(alice.logout[0]?.redirectUrl, 'https://lucidity.build/connect-computer/return');

  const signIn = browser({pathname: '/connect-computer/return', storage: alice.storage});
  await signIn.load();
  assert.equal(signIn.navigation[0], '/connect-computer#code=' + pairingCode);
  for (const target of [signIn.mounts[0]!.forceRedirectUrl, signIn.mounts[0]!.signUpForceRedirectUrl]) assert.equal(target, 'https://lucidity.build/connect-computer/return');
  assert.equal(signIn.mounts[0]!.signUpUrl, '/connect-computer/sign-up?pairing=1');
  const requests: {path: string; init: RequestInit}[] = [];
  const bob = browser({principal: 'bob', pathname: '/connect-computer/return', storage: alice.storage,
    fetch: (path, init) => { requests.push({path, init}); return inspected('Bob’s computer'); }});
  await bob.load();
  assert.equal(bob.element('account-identity').textContent, 'Signed in as bob@example.test');
  assert.match(bob.element('body').innerHTML, /Bob’s computer/);
  await bob.element('body').querySelector('#approve')!.onclick!();
  assert.match(bob.element('body').innerHTML, /Account connected/);
  assert.equal(bob.navigation.at(-1), '/connect-computer');
  assert.equal(bob.storage.size, 0);
  assert.deepEqual(requests.map(({path, init}) => [path, init.body]), [
    ['/api/auth/computers/inspect', JSON.stringify({code: pairingCode})],
    ['/api/auth/computers/approve', JSON.stringify({code: pairingCode})],
  ]);
  for (const {init} of requests) assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer session-bob');
  for (const {init} of requests) assert.equal(init.redirect, 'error');
});

it('discards late approval results across session changes, even for the same user', async () => {
  let finish!: (response: Response) => void;
  const page = browser({principal: 'alice', hash: '#code=' + pairingCode, fetch: (path, init) => {
    if (path.endsWith('/approve')) return new Promise(resolve => { finish = resolve; });
    return reply({name: new Headers(init.headers).get('Authorization'), code: pairingCode});
  }});
  await page.load();
  const approval = page.element('body').querySelector('#approve')!.onclick!();
  await settle();
  await page.setAccount('alice', 'new-session');
  finish(reply({ok: true}));
  await approval;
  assert.match(page.element('body').innerHTML, /Bearer session-new-session/);
  assert.doesNotMatch(page.element('body').innerHTML, /Account connected/);
  assert.deepEqual(page.navigation, []);
});

it('offers restart for an expired code and retry for transient lookups or failed sign-out', async () => {
  let attempts = 0;
  const page = browser({principal: 'alice', hash: '#code=' + pairingCode, fetch: () => ++attempts === 1 ? reply({}, 503) : reply({}, 410)});
  await page.load();
  assert.match(page.element('body').innerHTML, /Try again/);
  page.element('body').querySelector('#retry')!.onclick!();
  await settle();
  assert.match(page.element('body').innerHTML, /already approved, or it expired/);
  assert.match(page.element('body').innerHTML, /you’re done here/);
  const lost = browser({pathname: '/connect-computer/return'});
  await lost.load();
  assert.match(lost.element('body').innerHTML, /start a new connection/);
  assert.deepEqual(lost.mounts, []);
  const signOut = browser({principal: 'alice', pathname: '/connect-computer/sign-out'});
  signOut.failLogout();
  await signOut.load();
  signOut.element('body').querySelector('#confirm-sign-out')!.onclick!();
  await settle();
  assert.equal(signOut.element('error').textContent, 'Couldn’t sign out. Try again.');
  assert.ok(signOut.element('body').querySelector('#confirm-sign-out'));
});

it('keeps the code available when Clerk fails to load on the OAuth return page', async () => {
  const start = browser({hash: '#code=' + pairingCode});
  await start.load();
  const callback = browser({pathname: '/connect-computer/return', storage: start.storage});
  callback.failLoad();
  await callback.load();
  assert.deepEqual(callback.navigation, []);
  assert.deepEqual([...start.storage.values()], [pairingCode]);
  assert.match(callback.element('body').innerHTML, /Sign-in couldn’t load/);
});

it('recovers from a blank sign-in widget on return and continues when the session arrives first', async () => {
  const start = browser({hash: '#code=' + pairingCode});
  await start.load();
  const requests: RequestInit[] = [];
  const returned = browser({pathname: '/connect-computer/return', storage: start.storage,
    fetch: (_, init) => { requests.push(init); return reply({name: 'Fixture computer', code: pairingCode}); }});
  await returned.load();
  assert.deepEqual(returned.navigation, ['/connect-computer#code=' + pairingCode]);
  assert.equal(returned.element('sign-in').innerHTML, '', 'Clerk did not render the widget');
  returned.element('auth-help').querySelector('#reload-sign-in')!.onclick!();
  assert.equal(returned.navigation.at(-1), 'reload');
  assert.equal(requests.length, 0);

  await returned.setAccount('bob', 'new-session', 'active', false);
  assert.equal(returned.element('account-identity').textContent, 'Signed in as bob@example.test');
  assert.equal(returned.element('sign-in').hidden, true);
  assert.equal(returned.unmounts, 1);
  assert.ok(returned.element('body').querySelector('#approve'));
  assert.equal(requests[0]?.body, JSON.stringify({code: pairingCode}));
});

it('waits for an active session and notices a pending session completing in place', async () => {
  let inspections = 0;
  const page = browser({hash: '#code=' + pairingCode, fetch: () => {
    inspections++;
    return reply({name: 'Fixture computer', code: pairingCode});
  }});
  await page.load();
  await page.setUserOnly('bob');
  assert.match(page.element('body').innerHTML, /Finishing sign-in/);
  assert.equal(page.element('sign-in').hidden, true);
  await page.setAccount('bob', 'pending-session', 'pending');
  assert.match(page.element('body').innerHTML, /Finish signing in/);
  assert.equal(page.element('body').querySelector('#restart-sign-in')?.href, '/connect-computer/sign-out#code=' + pairingCode);
  assert.equal(page.element('sign-in').hidden, false);
  assert.equal(page.element('account').hidden, true);
  assert.equal(inspections, 0);
  await page.setSessionStatus('active');
  assert.ok(page.element('body').querySelector('#approve'));
  assert.equal(page.element('sign-in').hidden, true);
  assert.equal(inspections, 1);
});

it('keeps signup on the public page and preserves pairing through signup and OAuth return', async () => {
  const signIn = browser({hash: '#code=' + pairingCode});
  await signIn.load();
  const page = browser({pathname: '/connect-computer/sign-up', search: '?pairing=1', storage: signIn.storage});
  await page.load();
  assert.equal(page.mounts.length, 0);
  assert.equal(page.signUps.length, 1);
  assert.equal(page.signUps[0]!.routing, 'virtual');
  assert.equal(page.signUps[0]!.signInUrl, '/connect-computer?pairing=1');
  assert.equal(page.signUps[0]!.forceRedirectUrl, 'https://lucidity.build/connect-computer/return');
  assert.equal(page.signUps[0]!.signInForceRedirectUrl, 'https://lucidity.build/connect-computer/return');
  assert.deepEqual([...page.storage.values()], [pairingCode]);
  assert.equal(page.element('body').innerHTML, '');
  assert.equal(page.element('desktop-downloads').hidden, true);
  await page.setAccount('new-user');
  assert.equal(page.unmounts, 1);
  assert.equal(page.element('auth-help').hidden, true);
});


it('asks to restart pairing if switching forms loses the browser pairing state', async () => {
  const page = browser({pathname: '/connect-computer/sign-up', search: '?pairing=1'});
  await page.load();
  assert.match(page.element('body').innerHTML, /This connection can’t be used/);
  assert.equal(page.signUps.length, 0);
});

it('sends Lucidity Build sign-ins back to the app instead of offering downloads', async () => {
  const page = browser({principal: 'alice', hash: '#code=' + pairingCode + '&from=desktop',
    fetch: (path) => path.endsWith('/inspect') ? reply({name: 'Alice’s Mac', code: pairingCode}) : reply({ok: true})});
  await page.load();
  assert.match(page.element('body').innerHTML, /Sign in to<br>Lucidity Build\?/);
  await page.element('body').querySelector('#approve')!.onclick!();
  assert.match(page.element('body').innerHTML, /href="lucidity-build:\/\/open"/);
  assert.equal(page.element('desktop-downloads').hidden, true);
  assert.equal(page.storage.size, 0);
});

it('keeps the bundled setup marker through sign-in and points back to the setup tab', async () => {
  const start = browser({hash: '#code=' + pairingCode + '&from=setup'});
  await start.load();
  assert.equal(start.mounts[0]!.forceRedirectUrl, 'https://lucidity.build/connect-computer/return');
  assert.equal(start.storage.get('lucidity:pairing-from'), 'setup');
  const back = browser({principal: 'alice', pathname: '/connect-computer/return', storage: start.storage,
    fetch: (path) => path.endsWith('/inspect') ? reply({name: 'Alice’s PC', code: pairingCode}) : reply({ok: true})});
  await back.load();
  assert.equal(back.navigation[0], '/connect-computer#code=' + pairingCode + '&from=setup');
  await back.element('body').querySelector('#approve')!.onclick!();
  assert.match(back.element('body').innerHTML, /Back to<br>setup\./);
  assert.equal(back.element('desktop-downloads').hidden, true);
  assert.equal(back.storage.size, 0);
});

it('ignores an unknown marker and offers downloads as before', async () => {
  const page = browser({principal: 'alice', hash: '#code=' + pairingCode + '&from=other',
    fetch: (path) => path.endsWith('/inspect') ? reply({name: 'Alice’s Mac', code: pairingCode}) : reply({ok: true})});
  await page.load();
  await page.element('body').querySelector('#approve')!.onclick!();
  assert.match(page.element('body').innerHTML, /Back to your<br>computer\./);
  assert.equal(page.element('desktop-downloads').hidden, false);
});

const agentCode = 'FEDCBA987654FEDCBA987654';
function pairingServer(fail: (path: string, code: string) => boolean = () => false) {
  const calls: string[] = [];
  return { calls, fetch: (path: string, init: RequestInit) => {
    const code = JSON.parse(String(init.body)).code as string;
    calls.push(path.split('/').pop() + ':' + code);
    if (fail(path, code)) return reply({}, 410);
    return path.endsWith('/inspect') ? reply({name: code === agentCode ? 'Alice’s PC' : 'Lucidity Build on Alice’s PC', code}) : reply({ok: true});
  } };
}

it('approves the app sign-in and this computer’s background agent with one click', async () => {
  const server = pairingServer();
  const page = browser({principal: 'alice', hash: `#code=${pairingCode}&from=desktop&computer=${agentCode}`, fetch: server.fetch});
  await page.load();
  const shown = page.element('body').innerHTML;
  assert.match(shown, /connects this computer’s background agent/);
  assert.match(shown, /Background agent on Alice’s PC/);
  assert.match(shown, /FEDC BA98 7654/);
  await page.element('body').querySelector('#approve')!.onclick!();
  assert.deepEqual(server.calls, [`inspect:${pairingCode}`, `inspect:${agentCode}`, `approve:${pairingCode}`, `approve:${agentCode}`]);
  assert.match(page.element('body').innerHTML, /this computer is connected/);
  assert.equal(page.element('desktop-downloads').hidden, true);
  assert.equal(page.storage.size, 0);
});

it('signs in to the app alone when the agent request has expired', async () => {
  const server = pairingServer((_, code) => code === agentCode);
  const page = browser({principal: 'alice', hash: `#code=${pairingCode}&from=desktop&computer=${agentCode}`, fetch: server.fetch});
  await page.load();
  assert.doesNotMatch(page.element('body').innerHTML, /Background agent/);
  await page.element('body').querySelector('#approve')!.onclick!();
  assert.deepEqual(server.calls, [`inspect:${pairingCode}`, `inspect:${agentCode}`, `approve:${pairingCode}`]);
  assert.match(page.element('body').innerHTML, /You’re signed in\. Lucidity Build continues by itself/);
});

it('declines both requests together', async () => {
  const server = pairingServer();
  const page = browser({principal: 'alice', hash: `#code=${pairingCode}&from=desktop&computer=${agentCode}`, fetch: server.fetch});
  await page.load();
  await page.element('body').querySelector('#deny')!.onclick!();
  assert.deepEqual(server.calls.slice(2), [`deny:${pairingCode}`, `deny:${agentCode}`]);
  assert.match(page.element('body').innerHTML, /Request declined/);
});

it('ignores a second code that did not come from the app’s own sign-in', async () => {
  for (const hash of [`#code=${pairingCode}&computer=${agentCode}`, `#code=${pairingCode}&from=setup&computer=${agentCode}`,
    `#code=${pairingCode}&from=desktop&computer=${pairingCode}`, `#code=${pairingCode}&from=desktop&computer=nothex`]) {
    const server = pairingServer();
    const page = browser({principal: 'alice', hash, fetch: server.fetch});
    await page.load();
    await page.element('body').querySelector('#approve')!.onclick!();
    assert.deepEqual(server.calls, [`inspect:${pairingCode}`, `approve:${pairingCode}`], hash);
  }
});

it('keeps both codes through sign-in', async () => {
  const start = browser({hash: `#code=${pairingCode}&from=desktop&computer=${agentCode}`});
  await start.load();
  assert.equal(start.storage.get('lucidity:pairing-computer'), agentCode);
  const server = pairingServer();
  const back = browser({principal: 'alice', pathname: '/connect-computer/return', storage: start.storage, fetch: server.fetch});
  await back.load();
  assert.equal(back.navigation[0], `/connect-computer#code=${pairingCode}&from=desktop&computer=${agentCode}`);
  await back.element('body').querySelector('#approve')!.onclick!();
  assert.deepEqual(server.calls.slice(2), [`approve:${pairingCode}`, `approve:${agentCode}`]);
  assert.equal(back.storage.size, 0);
});
