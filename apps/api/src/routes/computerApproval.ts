import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import {
  setupPage,
  setupIllustration,
  escapeSetupHtml,
  PAIRING_WEB_ORIGIN,
} from '@lucidity/shared';
import { desktopDownloads } from './desktopDownloads.js';

export function clerkFrontend(key: string): string {
  if (!/^pk_(test|live)_[A-Za-z0-9_=\-]+$/.test(key))
    throw new Error('Invalid Clerk publishable key');
  const domain = Buffer.from(key.split('_')[2]!, 'base64')
    .toString()
    .replace(/\$$/, '');
  if (!/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(domain))
    throw new Error('Invalid Clerk frontend');
  return `https://${domain}`;
}

export const approvalScript = `
const box = document.getElementById('body');
const error = document.getElementById('error');
const code = new URLSearchParams(location.hash.slice(1)).get('code') || '';
const downloads = document.getElementById('desktop-downloads');
downloads.hidden = Boolean(code);
document.getElementById('setup-guide').hidden = Boolean(code);
const showError = e => { error.textContent = e.message || 'Could not connect. Please try again.'; error.hidden = false; };
const escape = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function request(path, body, method = 'POST') {
  const token = await Clerk.session.getToken();
  if (!token) throw new Error('Please sign in again.');
  const r = await fetch('/api/auth/computers' + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 204) return;
  const value = await r.json();
  if (!r.ok) throw new Error(value.error || 'Please try again.');
  return value;
}
async function manage() {
  const computers = await request('', undefined, 'GET');
  box.innerHTML = computers.length
    ? '<p class="eyebrow">Your connections</p><h1>Make yourself<br>at home.</h1><p class="lead">Manage the computers you have authorized. Disconnecting one leaves your other credentials intact.</p><div class="manage"></div>'
    : '<p class="eyebrow">Your first connection</p><h1>Connect your<br>computer.</h1><p class="lead">Install Lucidity on your computer, then link it to the account you use on your phone.</p><div class="manage"></div>';
  const list = box.querySelector('.manage');
  for (const computer of computers) {
    const card = document.createElement('div'); card.className = 'card';
    card.innerHTML = '<div><strong>' + escape(computer.name) + '</strong><p>Connected ' + escape(new Date(computer.createdAt).toLocaleDateString()) + '</p></div><button class="secondary">Disconnect</button>';
    card.querySelector('button').onclick = async () => {
      if (!confirm('Disconnect ' + computer.name + '? Its AI connection will stop.')) return;
      try { await request('/' + computer.id, undefined, 'DELETE'); await manage(); } catch(e) { showError(e); }
    }; list.append(card);
  }
}
let accountId;
async function renderAccount() {
  if (!Clerk.user || !Clerk.session) return;
  if (accountId === Clerk.user.id) return;
  accountId = Clerk.user.id;
  document.getElementById('sign-in').hidden = true;
  document.getElementById('account').textContent = Clerk.user.primaryEmailAddress?.emailAddress || 'Signed in';
  try {
    if (!code) return await manage();
    const candidate = await request('/inspect', {code});
    box.innerHTML = '<p class="eyebrow">One last check</p><h1>Is this your<br>computer?</h1><p class="lead">Only approve a request you started in Lucidity. Match this code with the one in the requesting window.</p><div class="card"><strong>' + escape(candidate.name) + '</strong><p class="code">' + escape(candidate.code.match(/.{1,4}/g).join(' ')) + '</p></div><p class="fine">This gives your computer access to your Lucidity account. You can disconnect it here at any time.</p><div class="actions"><button class="primary" id="approve">Connect this computer <span aria-hidden="true">→</span></button><button class="secondary" id="deny">This isn’t mine</button></div>';
    for (const action of ['approve','deny']) box.querySelector('#' + action).onclick = async () => {
      box.querySelectorAll('button').forEach(b => b.disabled = true); error.hidden = true;
      try {
        await request('/' + action, {code});
        if (action === 'approve') downloads.hidden = false;
        box.innerHTML = action === 'approve' ? '<div class="seal" aria-hidden="true">✓</div><p class="eyebrow">Account connected</p><h1>Back to your<br>computer.</h1><p class="lead">Your account is connected. Return to the Lucidity window to continue.</p><a href="/connect-computer">Manage connected computers</a>' : '<h1>Request declined.</h1><p class="lead">This computer has not been given access.</p>';
      } catch(e) { showError(e); box.querySelectorAll('button').forEach(b => b.disabled = false); }
    };
    box.querySelector('h1').tabIndex = -1; box.querySelector('h1').focus();
  } catch(e) { box.innerHTML = '<h1>Let’s try that again.</h1><p class="lead">Start a new connection from the Lucidity window on your computer.</p>'; showError(e); }
}
window.addEventListener('load', async () => {
  try {
    if (!window.Clerk) throw new Error('Sign-in could not load. Check your connection and reload this page.');
    await Clerk.load({ui:{ClerkUI:window.__internal_ClerkUICtor}});
    if (!Clerk.user) { box.innerHTML = '<p class="eyebrow">Your Lucidity account</p><h1>A familiar place.<br>A new connection.</h1><p class="lead">Sign in with the same account you use on your phone.</p>'; Clerk.mountSignIn(document.getElementById('sign-in'), {forceRedirectUrl:location.href, signUpForceRedirectUrl:location.href}); }
    Clerk.addListener(() => { void renderAccount(); });
    await renderAccount();
  } catch(e) { showError(e); }
});
`;

const router = new Hono();
const setupGuide = `<section id="setup-guide" aria-labelledby="setup-title" hidden>
<h2 id="setup-title">Start on your computer</h2>
<p>Your phone works on its own. Connect a computer to add AI conversations and local tools.</p>
<ol class="details">
<li>Install <a href="https://nodejs.org/en/download">Node.js 22.13 or newer</a>. On Windows, install <a href="https://git-scm.com/downloads/win">Git for Windows</a>, including Git Bash, for Claude and local coding.</li>
<li>Open PowerShell on Windows or Terminal on macOS/Linux and run these commands, one at a time:
<pre style="white-space:pre-wrap;overflow-wrap:anywhere"><code>npm install -g @opencorelabs/lucidity@latest
lucidity setup</code></pre></li>
<li>In the setup window, choose <strong>Connect my account</strong>. Sign in with the same Lucidity account as your phone, match the displayed code, and approve your computer. Setup includes the code in the link automatically.</li>
<li>Return to the setup window, choose a signed-in AI provider, and finish. To add Lucidity tools to your own Claude Code or Codex sessions, select that app under <strong>Make it yours</strong>.</li>
</ol>
<p class="fine">Keep the terminal open while using AI on Windows. On your phone, open <strong>Connect a computer</strong> to check its status.</p>
<details><summary>Updating an existing installation</summary><p>Stop the foreground agent with Ctrl+C, then run:</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere"><code>npm install -g @opencorelabs/lucidity@latest
lucidity --deliver stdout</code></pre><p class="fine">Your connection and settings stay saved. If you installed the macOS background agent, run <code>lucidity install</code> after updating to restart it.</p></details>
</section>`;
router.get('/', (c) => {
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  const hostname = new URL(c.req.url).hostname;
  const key = process.env.CLERK_PUBLISHABLE_KEY ?? '';
  const origin = clerkFrontend(key);
  const buildActive = origin === 'https://clerk.lucidity.build';
  const apiHost = hostname === 'api.lucidity.my' || hostname === 'api.lucidity.build';
  const legacyWebHost = hostname === 'lucidity.my' || hostname === 'www.lucidity.my';
  const useLegacySignIn = hostname === 'lucidity.build' && origin === 'https://clerk.lucidity.my';
  if (apiHost || (buildActive && legacyWebHost) || useLegacySignIn) {
    // Browsers carry the original URL fragment through a redirect whose target
    // has no fragment, keeping existing pairing links usable on the public host.
    const publicOrigin = buildActive || hostname === 'api.lucidity.build'
      ? PAIRING_WEB_ORIGIN
      : 'https://lucidity.my';
    return c.redirect(`${publicOrigin}/connect-computer`, 307);
  }
  const nonce = randomBytes(18).toString('base64');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data: https:; connect-src 'self' ${origin} https://*.clerk.com https://*.clerk.accounts.dev; frame-src ${origin} https://*.clerk.com https://*.clerk.accounts.dev https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  );
  const body = `<main class="frame"><aside class="rail"><span class="tiny">Connect a computer</span><h2>A little setup.<br>A lot of possibility.</h2>${setupIllustration}<p class="rail-note">Your tasks stay with you. Your computer brings the AI.</p></aside><section class="content"><div id="body"><p class="eyebrow">A secure connection</p><h1>Welcome back.</h1><p class="lead">Getting your sign-in ready…</p></div><div id="sign-in"></div><p id="account" class="fine"></p><div id="error" class="notice error" role="alert" hidden></div></section></main>`;
  const legalLinks = '<nav class="fine" aria-label="About Lucidity"><a href="/about">About Lucidity</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></nav>';
  return c.html(
    setupPage(
      body.replace('</section></main>', desktopDownloads({ hidden: true }) + setupGuide + legalLinks + '</section></main>'),
      approvalScript,
      nonce,
      `<script nonce="${nonce}" defer crossorigin="anonymous" src="${origin}/npm/@clerk/ui@1/dist/ui.browser.js"></script><script nonce="${nonce}" defer crossorigin="anonymous" data-clerk-publishable-key="${escapeSetupHtml(key)}" src="${origin}/npm/@clerk/clerk-js@6/dist/clerk.browser.js"></script>`,
      'light',
    ),
  );
});
export default router;
