import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import {
  setupPage,
  setupIllustration,
  escapeSetupHtml,
  DESKTOP_LINK_SCHEME,
  PAIRING_WEB_ORIGIN,
} from '@lucidity/shared';
import { desktopDownloads, desktopDownloadAssets } from './desktopDownloads.js';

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
const signIn = document.getElementById('sign-in');
const authHelp = document.getElementById('auth-help');
const account = document.getElementById('account');
const identity = document.getElementById('account-identity');
const switchAccount = document.getElementById('switch-account');
const openSignOut = document.getElementById('open-sign-out');
const downloads = document.getElementById('desktop-downloads');
const guide = document.getElementById('setup-guide');
const pairingPath = '/connect-computer';
const signUpPath = pairingPath + '/sign-up';
const creatingAccount = location.pathname === signUpPath;
const returnPath = pairingPath + '/return';
const signOutPath = pairingPath + '/sign-out';
const storageKey = 'lucidity:pairing-return';
// Who opened this link: 'desktop' is Lucidity Build signing in, 'setup' is the
// daemon setup bundled with it. Older clients and npm setup send nothing, and
// get the download links. Display only; it grants nothing.
const fromKey = 'lucidity:pairing-from';
// Lucidity Build can start this computer's background agent pairing alongside
// its own sign-in and send both codes here, so one approval covers both.
const computerKey = 'lucidity:pairing-computer';
const signingOutPage = location.pathname === signOutPath;
const returning = location.pathname === returnPath;
const authTransfer = new URLSearchParams(location.search).get('pairing') === '1';
let code = new URLSearchParams(location.hash.slice(1)).get('code') || '';
let from = new URLSearchParams(location.hash.slice(1)).get('from') || '';
let computer = new URLSearchParams(location.hash.slice(1)).get('computer') || '';
let lostCode = false;
if (returning || (authTransfer && !code)) {
  try { code = sessionStorage.getItem(storageKey) || ''; from = sessionStorage.getItem(fromKey) || ''; computer = sessionStorage.getItem(computerKey) || ''; }
  catch { code = ''; }
  lostCode = !code;
}
if (from !== 'desktop' && from !== 'setup') from = '';
// Only the app's own sign-in carries a second code, and never a copy of the first.
if (from !== 'desktop' || !/^[A-F0-9]{24}$/.test(computer) || computer === code) computer = '';
downloads.hidden = guide.hidden = Boolean(code || returning || signingOutPage);

function pairingLink(path) {
  return path + (code ? '#' + new URLSearchParams(Object.assign({code}, from ? {from} : {}, computer ? {computer} : {})) : '');
}
// Clerk normalizes link fragments, so only a non-secret marker crosses forms.
function authLink(path) {
  return path + (code ? '?pairing=1' : '');
}
function returnUrl() {
  // Clerk can carry its redirect URL through a provider's query string.
  if (code) {
    sessionStorage.setItem(storageKey, code);
    if (from) sessionStorage.setItem(fromKey, from); else sessionStorage.removeItem(fromKey);
    if (computer) sessionStorage.setItem(computerKey, computer); else sessionStorage.removeItem(computerKey);
  }
  return location.origin + (code ? returnPath : pairingPath);
}
const escape = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let active;
let signingOut = false;
let signInMounted = false;
let signUpMounted = false;

function showError(message) {
  error.textContent = message;
  error.hidden = false;
}
function focusHeading() {
  const heading = box.querySelector('h1');
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}
function hideAccount() {
  account.hidden = true;
  identity.textContent = '';
  error.hidden = true;
  error.textContent = '';
}
function sessionUser() {
  return Clerk.session ? Clerk.session.user : Clerk.user;
}
function current(view) {
  return active === view && !view.controller.signal.aborted &&
    Clerk.session?.id === view.sessionId && Clerk.session?.status === view.status &&
    sessionUser()?.id === view.userId;
}
async function request(view, path, body, method = 'POST') {
  const token = await view.session.getToken();
  if (!current(view)) throw new Error('Account changed');
  if (!token) throw Object.assign(new Error('Please sign in again.'), {status: 401});
  const r = await fetch('/api/auth/computers' + path, { method, credentials: 'omit', redirect: 'error',
    signal: view.controller.signal, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw Object.assign(new Error('Could not complete the request.'), {status: r.status});
  if (r.status !== 204) return await r.json();
}
function restart(title, lead = 'Return to the Lucidity setup window, cancel the old request and start a new connection.') {
  box.innerHTML = '<h1>' + title + '</h1><p class="lead">' + lead + '</p><a href="/connect-computer">Manage connected computers</a>';
  focusHeading();
}
// Opening the same link again after approving it lands here. Say it probably worked.
function usedOrExpired() {
  restart('This request was already approved, or it expired.', 'If you already chose Connect this computer, you’re done here. The Lucidity setup window moves on by itself within a few seconds. If it still says Waiting for your approval, choose Start a new request there.');
}
function loadError(view, e) {
  if (!current(view)) return;
  if (code && e.status === 410) {
    usedOrExpired();
    return;
  }
  box.innerHTML = '<h1>Couldn’t load this page.</h1><button class="primary" id="retry" type="button">Try again</button>';
  box.querySelector('#retry').onclick = () => { void renderAccount(true); };
  showError(e.status === 401 ? 'Try again or use another account to sign in again.' : 'Check your connection and try again.');
  focusHeading();
}
function setBusy(view, busy) {
  view.busy = busy;
  switchAccount.disabled = openSignOut.disabled = busy;
  box.querySelectorAll('button').forEach(button => { button.disabled = busy; });
}
async function manage(view) {
  const computers = await request(view, '', undefined, 'GET');
  if (!current(view)) return;
  box.innerHTML = computers.length
    ? '<p class="eyebrow">Your connections</p><h1>Connected computers</h1><p class="lead">Manage the computers you’ve authorized for this account.</p><div class="manage"></div>'
    : '<p class="eyebrow">Your first connection</p><h1>Connect your<br>computer.</h1><p class="lead">Download Lucidity Build, then open the app and follow the setup steps to connect this computer.</p><div class="manage"></div>';
  const list = box.querySelector('.manage');
  for (const computer of computers) {
    const card = document.createElement('div'); card.className = 'card';
    card.innerHTML = '<div style="min-width:0;overflow-wrap:anywhere"><strong>' + escape(computer.name) + '</strong><p>Connected ' + escape(new Date(computer.createdAt).toLocaleDateString()) + '</p></div><button class="secondary" type="button">Disconnect</button>';
    card.querySelector('button').onclick = async () => {
      if (!current(view) || view.busy || !confirm('Disconnect ' + computer.name + '? Its AI connection will stop.')) return;
      setBusy(view, true);
      error.hidden = true;
      try { await request(view, '/' + encodeURIComponent(computer.id), undefined, 'DELETE'); await manage(view); }
      catch { if (current(view)) showError('Couldn’t disconnect this computer. Try again.'); }
      finally { if (current(view)) { setBusy(view, false); focusHeading(); } }
    };
    list.append(card);
  }
}
async function inspect(view) {
  const candidate = await request(view, '/inspect', {code});
  if (!current(view)) return;
  // An expired or used agent request must not block signing in to the app;
  // the app falls back to its own setup page for the agent.
  const agent = computer ? await request(view, '/inspect', {code: computer}).catch(() => null) : null;
  if (!current(view)) return;
  if (!agent) computer = '';
  const card = item => '<div class="card" style="overflow-wrap:anywhere"><strong>' + escape(item.name) + '</strong><p class="code">' + escape(item.code.match(/.{1,4}/g).join(' ')) + '</p></div>';
  const heading = agent ? '<h1>Sign in to<br>Lucidity Build?</h1><p class="lead">This signs in Lucidity Build and connects this computer’s background agent, so your work keeps running when the app is closed. Only continue if you just chose to sign in from Lucidity Build, and the first code matches the request it shows.</p>'
    : from === 'desktop' ? '<h1>Sign in to<br>Lucidity Build?</h1><p class="lead">Only continue if you just chose to sign in from Lucidity Build, and this code matches the request it shows.</p>' : '<h1>Is this your<br>computer?</h1><p class="lead">Only approve a request you started in Lucidity. Match this code with the one in the requesting window.</p>';
  box.innerHTML = '<p class="eyebrow">One last check</p>' + heading + card(candidate) + (agent ? card({name: 'Background agent on ' + agent.name, code: agent.code}) : '') + '<p class="fine">This gives your computer access to the account shown above. You can disconnect it here at any time.</p><div class="actions"><button class="primary" id="approve" type="button">Connect this computer <span aria-hidden="true">→</span></button><button class="secondary" id="deny" type="button">This isn’t mine</button></div>';
  for (const action of ['approve','deny']) box.querySelector('#' + action).onclick = async () => {
    if (!current(view) || view.busy) return;
    setBusy(view, true);
    error.hidden = true;
    try {
      await request(view, '/' + action, {code});
      if (!current(view)) return;
      // The app's sign-in is done. If the agent's approval fails, the app
      // notices and offers its own setup page instead.
      const agentConnected = computer ? await request(view, '/' + action, {code: computer}).then(() => action === 'approve', () => false) : false;
      if (!current(view)) return;
      code = computer = '';
      try { sessionStorage.removeItem(storageKey); sessionStorage.removeItem(fromKey); sessionStorage.removeItem(computerKey); } catch { /* The request is already complete. */ }
      history.replaceState(null, '', pairingPath);
      // Someone who started in Lucidity Build already has it; only npm setup needs the downloads.
      if (action === 'approve' && !from) downloads.hidden = false;
      box.innerHTML = action !== 'approve' ? '<h1>Request declined.</h1><p class="lead">This computer has not been given access.</p>'
        : from === 'desktop' ? '<div class="seal" aria-hidden="true">✓</div><p class="eyebrow">Signed in</p><h1>Back to<br>Lucidity Build.</h1><p class="lead">' + (agentConnected ? 'You’re signed in and this computer is connected. Lucidity Build finishes setting it up by itself. If it doesn’t come forward, open it here.' : 'You’re signed in. Lucidity Build continues by itself. If it doesn’t come forward, open it here.') + '</p><div class="actions"><a class="primary" href="${DESKTOP_LINK_SCHEME}://open">Open Lucidity Build <span aria-hidden="true">→</span></a></div>'
        : from === 'setup' ? '<div class="seal" aria-hidden="true">✓</div><p class="eyebrow">Account connected</p><h1>Back to<br>setup.</h1><p class="lead">Your account is connected. Go back to the Lucidity setup tab, which finishes by itself, and keep it open until it says Everything, switched on.</p>'
        : '<div class="seal" aria-hidden="true">✓</div><p class="eyebrow">Account connected</p><h1>Back to your<br>computer.</h1><p class="lead">Your account is connected. Return to the Lucidity window to continue.</p><a href="/connect-computer">Manage connected computers</a>';
      focusHeading();
    } catch(e) {
      if (!current(view)) return;
      if (e.status === 410) usedOrExpired();
      else showError(e.status === 401 ? 'Use another account to sign in again.' : 'Couldn’t update the connection. Try again.');
    } finally {
      if (current(view)) setBusy(view, false);
    }
  };
  focusHeading();
}
async function endSession(view) {
  if (!current(view) || view.busy || signingOut) return;
  signingOut = true;
  view.controller.abort();
  hideAccount();
  box.innerHTML = '<h1>Signing out…</h1>';
  focusHeading();
  try {
    await Clerk.signOut({redirectUrl: returnUrl()});
  } catch {
    signingOut = false;
    void renderAccount(true).catch(signInError);
    showError('Couldn’t sign out. Try again.');
  }
}
async function renderAccount(force = false) {
  if (signingOut) return;
  const { session } = Clerk;
  const user = sessionUser();
  const status = session?.status;
  const signedIn = status === 'active' && !!user;
  if (!force && active && current(active)) return;
  active?.controller.abort();
  const view = active = { session, sessionId: session?.id, status, userId: user?.id, controller: new AbortController(), busy: false };
  hideAccount();
  downloads.hidden = guide.hidden = Boolean(code || lostCode || signingOutPage);

  if (signedIn && signInMounted) {
    Clerk.unmountSignIn(signIn);
    signInMounted = false;
  }
  if (signedIn && signUpMounted) {
    Clerk.unmountSignUp(signIn);
    signUpMounted = false;
  }
  signIn.hidden = true;
  authHelp.hidden = true;
  if (signedIn) {
    identity.textContent = 'Signed in as ' + (user.primaryEmailAddress?.emailAddress || user.primaryPhoneNumber?.phoneNumber || user.fullName || user.username || 'your Lucidity account');
    account.hidden = false;
    openSignOut.hidden = switchAccount.hidden = signingOutPage;
    setBusy(view, false);
    openSignOut.onclick = () => { if (current(view) && !view.busy) location.assign(pairingLink(signOutPath)); };
    switchAccount.onclick = () => { void endSession(view); };
  }
  if (signingOutPage) {
    box.innerHTML = session
      ? '<h1>Sign out of this browser?</h1><p class="lead">Your connected computers and other devices will stay signed in.</p><div class="actions"><button class="primary" id="confirm-sign-out" type="button">Sign out</button><a class="secondary" id="back-to-computers">Cancel</a></div>'
      : '<h1>You’re signed out.</h1><a class="secondary" id="back-to-computers">Back to computer setup</a>';
    box.querySelector('#back-to-computers').href = pairingLink(pairingPath);
    const signOut = box.querySelector('#confirm-sign-out');
    if (signOut) signOut.onclick = () => { void endSession(view); };
    focusHeading();
    return;
  }
  if (lostCode || (code && !/^[A-F0-9]{24}$/.test(code))) {
    restart('This connection can’t be used.');
    return;
  }
  if (!signedIn) {
    const pending = status === 'pending';
    const finishing = status === 'active' || (!session && !!user);
    const title = pending ? 'Finish signing in' : finishing ? 'Finishing sign-in…' : 'Sign in to Lucidity';
    const detail = pending ? 'Complete the remaining steps below.' : finishing ? 'Waiting for your browser session.' : 'Connect a computer or manage the ones already linked to your account.';
    const restartLink = pending || status === 'active' ? '<a class="secondary" id="restart-sign-in">Start sign-in again</a>' : '';
    box.innerHTML = '<p class="eyebrow">Your Lucidity account</p><h1>' + title + '</h1><p class="lead" role="status">' + detail + '</p><div class="actions"><button class="secondary" id="reload-sign-in" type="button">Reload sign-in</button>' + restartLink + '</div>';
    const recovering = pending || finishing;
    authHelp.hidden = recovering;
    if (!recovering) {
      box.innerHTML = '';
      authHelp.innerHTML = '<details><summary>Trouble signing in?</summary><button class="secondary" id="reload-sign-in" type="button">Reload sign-in</button></details>';
    }
    if (restartLink) box.querySelector('#restart-sign-in').href = pairingLink(signOutPath);
    (recovering ? box : authHelp).querySelector('#reload-sign-in').onclick = () => {
      if (code && new URLSearchParams(location.hash.slice(1)).get('code') !== code)
        history.replaceState(null, '', pairingLink(pairingPath));
      location.reload();
    };
    signIn.hidden = finishing;
    if (!finishing && !signInMounted && !signUpMounted) {
      const redirect = returnUrl();
      // Keep Clerk's internal steps from rewriting the pairing-code fragment.
      if (creatingAccount) {
        Clerk.mountSignUp(signIn, {routing:'virtual', forceRedirectUrl:redirect, signInForceRedirectUrl:redirect, signInUrl:authLink(pairingPath)});
        signUpMounted = true;
      } else {
        Clerk.mountSignIn(signIn, {routing:'virtual', forceRedirectUrl:redirect, signUpForceRedirectUrl:redirect, signUpUrl:authLink(signUpPath)});
        signInMounted = true;
      }
    }
    focusHeading();
    return;
  }
  box.innerHTML = '<h1>' + (code ? 'Check your connection' : 'Connected computers') + '</h1><p role="status">Loading…</p>';
  try {
    if (code) await inspect(view);
    else await manage(view);
  } catch(e) { loadError(view, e); }
}

function signInError() {
  hideAccount();
  authHelp.hidden = true;
  signIn.hidden = true;
  box.innerHTML = '<h1>Sign-in couldn’t load.</h1><p class="lead">Check your connection and try again.</p><button class="primary" id="reload" type="button">Try again</button>';
  box.querySelector('#reload').onclick = () => location.reload();
  focusHeading();
}
function updateAccount() { void renderAccount().catch(signInError); }
window.addEventListener('load', async () => {
  try {
    if (!window.Clerk) return signInError();
    await Clerk.load({ui:{ClerkUI:window.__internal_ClerkUICtor}, appearance:{variables:{
      colorPrimary:'#c3e5cb', colorPrimaryForeground:'#18291e', colorBackground:'#171b18',
      colorForeground:'#f3f4ee', colorMutedForeground:'#a5afa8', colorInput:'#101211',
      colorInputForeground:'#f3f4ee', colorNeutral:'#f3f4ee', colorBorder:'#758078', colorRing:'#c3e5cb',
      colorMuted:'#1c221e', colorDanger:'#ffb2a8', fontFamily:'Geist, system-ui, sans-serif', borderRadius:'6px', fontSize:'16px'
    }, elements:{
      rootBox:{width:'100%'}, cardBox:{width:'100%',maxWidth:'100%',boxShadow:'none',border:'none',borderRadius:'0',overflow:'visible'},
      card:{background:'transparent',boxShadow:'none',border:'none',padding:'0',margin:'0',gap:'24px'},
      headerTitle:{fontSize:'28px',fontWeight:500,letterSpacing:'-.04em'},
      headerSubtitle:{color:'#a5afa8',fontSize:'15px'},
      socialButtonsIconButton:{minHeight:'48px',background:'#202722',boxShadow:'none'},
      socialButtonsBlockButton:{minHeight:'48px',background:'#202722',boxShadow:'none'},
      formFieldInput:{minHeight:'48px',background:'#101211',fontSize:'16px',boxShadow:'none'},
      formButtonPrimary:{minHeight:'48px',background:'#c3e5cb',color:'#18291e',fontSize:'16px',boxShadow:'none'},
      footer:{background:'transparent',backgroundImage:'none',padding:'24px 0 0'},
      footerAction:{gap:'4px',flexWrap:'wrap',justifyContent:'center'},
      footerActionText:{fontSize:'14px',margin:0}, footerActionLink:{color:'#c3e5cb',fontSize:'14px',whiteSpace:'nowrap'},
      formFieldLabel:{color:'#f3f4ee',fontSize:'14px'}
    }}});
    if (returning && code) {
      sessionStorage.removeItem(storageKey);
      sessionStorage.removeItem(fromKey);
      sessionStorage.removeItem(computerKey);
      history.replaceState(null, '', pairingLink(pairingPath));
    }
    Clerk.addListener(updateAccount);
    updateAccount();
  } catch { signInError(); }
});
window.addEventListener('pagehide', () => {
  active?.controller.abort();
  hideAccount();
  authHelp.hidden = true;
  signIn.hidden = true;
  box.textContent = '';
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
`;

const router = new Hono();
const setupGuide = `<section id="setup-guide" aria-labelledby="setup-title" hidden>
<h2 id="setup-title">Start on your computer</h2>
<p>Open Lucidity Build and sign in. Choose <strong>Set up this computer</strong> to connect your repositories and AI providers, or choose a computer you have already connected.</p>
<details><summary>Set up with the command line</summary>
<ol class="details">
<li>Install <a href="https://nodejs.org/en/download">Node.js 22.13 or newer</a>. On Windows, install <a href="https://git-scm.com/downloads/win">Git for Windows</a>, including Git Bash, for Claude and local coding.</li>
<li>Open PowerShell on Windows or Terminal on macOS/Linux and run these commands, one at a time:
<pre style="white-space:pre-wrap;overflow-wrap:anywhere"><code>npm install -g @opencorelabs/lucidity@latest
lucidity setup</code></pre></li>
<li>In the setup window, choose <strong>Connect my account</strong>. Sign in with your Lucidity account, match the displayed code, and approve your computer. Setup includes the code in the link automatically.</li>
<li>Return to the setup window. It finishes by itself, switches everything on and adds Lucidity to Claude Code and Codex if they are installed.</li>
</ol>
<p class="fine">Keep the terminal open while using the command-line agent on Windows.</p>
<details><summary>Updating an existing installation</summary><p>Stop the foreground agent with Ctrl+C, then run:</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere"><code>npm install -g @opencorelabs/lucidity@latest
lucidity --deliver stdout</code></pre><p class="fine">Your connection and settings stay saved. If you installed the macOS background agent, run <code>lucidity install</code> after updating to restart it.</p></details></details>
</section>`;
function renderPage(c: Context) {
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  const { hostname, pathname } = new URL(c.req.url);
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
    return c.redirect(`${publicOrigin}${pathname}`, 307);
  }
  const nonce = randomBytes(18).toString('base64');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data: https:; connect-src 'self' ${origin} https://*.clerk.com https://*.clerk.accounts.dev; frame-src ${origin} https://*.clerk.com https://*.clerk.accounts.dev https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  );
  const body = `<main class="frame"><aside class="rail"><span class="tiny">Connect a computer</span><h2>Your workspace.<br>Ready when you are.</h2>${setupIllustration}<p class="rail-note">Link your computer to Lucidity to work with your repositories and AI providers.</p></aside><section class="content">
<div id="account" role="region" aria-label="Browser account" hidden>
  <p id="account-identity"></p>
  <div class="account-actions"><button class="secondary" id="switch-account" type="button">Use another account</button><button class="secondary" id="open-sign-out" type="button">Sign out</button></div>
</div>
<div id="body"><p class="eyebrow">A secure connection</p><h1>Welcome back.</h1><p class="lead" role="status">Getting your sign-in ready…</p></div><div id="sign-in" hidden></div><div id="auth-help" hidden></div><div id="error" class="notice error" role="alert" hidden></div></section></main>`;

  return c.html(
    setupPage(
      body.replace('</section></main>', desktopDownloads({ hidden: true }) + setupGuide + '</section></main>'),
      approvalScript,
      nonce,
      `${desktopDownloadAssets(nonce)}<style nonce="${nonce}">#account{border-bottom:1px solid var(--line);margin-bottom:24px;padding-bottom:4px}#account-identity{font-size:14px;font-weight:600;overflow-wrap:anywhere;margin:0}.account-actions{display:flex;gap:20px;flex-wrap:wrap}.account-actions button{font-size:14px}#sign-in{margin-top:0}#auth-help{margin:20px 0 28px;color:var(--muted);font-size:14px}#auth-help summary{cursor:pointer;min-height:44px;padding:12px 0}#desktop-downloads{margin-top:28px}#sign-in .cl-formFieldInput,#sign-in .cl-socialButtonsIconButton,#sign-in .cl-socialButtonsBlockButton{border:1px solid #758078}#sign-in .cl-formFieldInput[aria-invalid=true]{border-color:#ffb2a8}#sign-in :focus-visible{outline:2px solid #c3e5cb;outline-offset:3px}</style><script nonce="${nonce}" defer crossorigin="anonymous" src="${origin}/npm/@clerk/ui@1/dist/ui.browser.js"></script><script nonce="${nonce}" defer crossorigin="anonymous" data-clerk-publishable-key="${escapeSetupHtml(key)}" src="${origin}/npm/@clerk/clerk-js@6/dist/clerk.browser.js"></script>`,
      'website',
    ),
  );
}
router.get('/', renderPage);
router.get('/sign-up', renderPage);
router.get('/sign-out', renderPage);
router.get('/return', renderPage);
export default router;
