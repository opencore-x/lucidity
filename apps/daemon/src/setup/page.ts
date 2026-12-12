import { PAIRING_WEB_ORIGIN, setupPage, setupIllustration } from '@lucidity/shared';

export const setupScript = `
let token = new URLSearchParams(location.hash.slice(1)).get('session');
if (token) { sessionStorage.setItem('luciditySetupSession', token); history.replaceState(null, '', '/'); }
token = token || sessionStorage.getItem('luciditySetupSession');
const content = document.getElementById('stage');
const error = document.getElementById('error');
let state = {}, selected = sessionStorage.getItem('luciditySetupProvider'), timer, busy = false, revision = 0;
// clients stays null until the user changes a box, so every detected client starts ticked.
let choices = {clients:null};
try { choices = {...choices, ...JSON.parse(sessionStorage.getItem('luciditySetupChoices') || '{}')}; } catch {}
let finished = null;
const escape = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function showError(e) { error.textContent = e.message || 'Something went wrong. Please try again.'; error.hidden = false; }
async function request(path, body) {
  const response = await fetch('/api/' + path, {method:'POST',headers:{'Content-Type':'application/json','X-Setup-Token':token || ''},body:JSON.stringify(body || {})});
  const value = await response.json();
  if(!response.ok) throw new Error(value.error || 'Please try again.');
  return value;
}
function render(step, html) {
  revision++; clearTimeout(timer); error.hidden = true;
  setStep(step);
  content.innerHTML = '<div class="section">' + html + '</div>';
  const title = content.querySelector('h1'); if(title) { title.tabIndex = -1; title.focus({preventScroll:true}); }
}
function setStep(step) {
  document.querySelectorAll('.steps li').forEach((li,i) => { li.className = i === step ? 'active' : i < step ? 'done' : ''; li.toggleAttribute('aria-current', i === step); li.querySelector('b').textContent = i < step ? '✓' : String(i+1); });
}
function button(id, fn) { document.getElementById(id).onclick = async () => { if(busy) return; busy = true; const b = document.getElementById(id); b.disabled = true; error.hidden = true; try { await fn(); } catch(e) { showError(e); } finally { busy = false; if(b.isConnected) b.disabled = false; } }; }
function welcome() {
  render(0, '<p class="eyebrow">A good place to begin</p><h1>Your ideas.<br>A little more reach.</h1><p class="lead">Connect this computer to bring AI conversations and a helping hand to Lucidity on your phone.</p>' + document.getElementById('art').innerHTML + '<div class="actions"><button class="primary" id="begin">Let’s get connected <span aria-hidden="true">→</span></button></div><p class="fine" style="margin-top:18px">Your tasks already work on their own. This adds the AI.</p>');
  button('begin', async () => { state = await request('begin'); connect(); });
}
function connect() {
  render(1, '<p class="eyebrow">Connect your account</p><h1>Same you.<br>New possibilities.</h1><p class="lead">Open Lucidity in a new tab, sign in, and confirm this computer. We’ll take care of the connection.</p><div class="card"><strong>' + escape(state.name) + '</strong><p class="code">' + escape(state.code.match(/.{1,4}/g).join(' ')) + '</p></div><div class="actions"><a class="primary" href="' + escape(state.approvalUrl) + '" target="_blank" rel="noopener noreferrer">Connect my account <span aria-hidden="true">↗</span></a></div><p class="status" style="margin-top:22px" role="status"><span class="dot"></span>Waiting for your approval</p><p class="fine">Keep this window open. The request expires in 10 minutes.</p><button class="secondary" id="new">Start a new request</button>');
  button('new', async () => { revision++; clearTimeout(timer); state = await request('begin', {restart:true}); connect(); });
  poll();
}
async function poll() {
  const expected = revision;
  try {
    const value = await request('poll');
    if(expected !== revision) return;
    if(value.status === 'approved') { state.account = value.account; return providers(); }
    if(value.status === 'denied') { showError(new Error('This request was declined. Start a new request when you’re ready.')); return; }
    error.hidden = true;
  } catch(e) { if(expected !== revision) return; showError(e); if(/expired|already used/i.test(e.message)) return; }
  timer = setTimeout(poll, 3000);
}
async function providers() {
  render(2, '<p class="eyebrow">Choose your AI</p><h1>A familiar<br>helping hand.</h1><p class="lead">Use the subscription you already have. Lucid will use this provider for chat and coding.</p><p class="fine">Connected as ' + escape(state.account.email) + '</p><div id="providers"><p class="status" role="status"><span class="dot"></span>Checking this computer…</p></div><div class="actions"><button class="primary" id="continue">Continue <span aria-hidden="true">→</span></button><button class="secondary" id="refresh">Check again</button></div><p class="fine" style="margin-top:18px">Not signed in yet? Continue anyway. Your computer stays connected, and you can sign in to Claude or Codex later from Lucidity Build under Settings, AI accounts.</p>');
  button('refresh', refreshProviders);
  button('continue', async () => switchOn());
  try { await refreshProviders(); } catch(e) { showError(e); }
}
async function refreshProviders() {
  const expected = revision;
  const result = await request('providers');
  if(expected !== revision) return;
  const box = document.getElementById('providers'); box.innerHTML = '';
  for (const p of result.providers) {
    const ready = p.auth === 'authenticated';
    const card = document.createElement('button'); card.className = 'card choice'; card.type = 'button';
    card.setAttribute('aria-pressed', String(selected === p.id));
    card.innerHTML = '<span class="card-head"><strong>' + escape(p.label) + '</strong><span class="badge ' + (ready ? 'good' : '') + '">' + (ready ? 'Signed in' : 'Not signed in') + '</span></span><p>' + (ready ? 'Your existing login is ready to use.' : escape(p.message)) + '</p>';
    card.onclick = () => { selected = p.id; sessionStorage.setItem('luciditySetupProvider', selected); box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed','false')); card.setAttribute('aria-pressed','true'); };
    box.append(card);
  }
  if(!selected) { const ready = result.providers.find(p => p.auth === 'authenticated'); if(ready) { selected = ready.id; box.querySelectorAll('button')[result.providers.indexOf(ready)].setAttribute('aria-pressed','true'); } }
}
function clientResults(rows) {
  return rows.map(c => '<div class="card"><span class="card-head"><strong>' + escape(c.label) + '</strong><span class="badge ' + (c.status === 'configured' ? 'good' : '') + '">' + (c.status === 'configured' ? 'Added' : 'Needs attention') + '</span></span><p>' + escape(c.message) + '</p></div>').join('');
}
async function clientChoices() {
  const expected = revision;
  const result = await request('clients');
  if(expected !== revision) return;
  const box = document.getElementById('clients');
  box.innerHTML = '';
  for(const c of result.clients) {
    const available = c.status === 'available';
    const card = document.createElement('label'); card.className = 'card checkrow';
    card.innerHTML = '<input type="checkbox" value="' + escape(c.id) + '" ' + (!available ? 'disabled ' : '') + '><span><strong>Use Lucidity in ' + escape(c.label) + '</strong><p>' + escape(c.message) + '</p></span>';
    const input = card.querySelector('input');
    input.checked = c.status === 'configured' || (available && (!Array.isArray(choices.clients) || choices.clients.includes(c.id)));
    input.onchange = () => { choices.clients = selectedClients(); sessionStorage.setItem('luciditySetupChoices', JSON.stringify(choices)); };
    box.append(card);
  }
}
function selectedClients() { return Array.from(document.querySelectorAll('#clients input:checked:not(:disabled)')).map(input => input.value); }
const clientSection = '<h2>Bring your tasks along.</h2><p>Access your Lucidity tasks, projects and comments in your own AI conversations. We add Lucidity to every app found on this computer; untick any you don’t want.</p><div id="clients"><p class="status" role="status">Checking your apps…</p></div><p class="fine">Your AI app may ask you to approve its tools. Local files and memories are not shared by this connection.</p>';
const desktopDownload = '<p><a href="${PAIRING_WEB_ORIGIN}/about#desktop-downloads">Download Lucidity Build</a></p>';
async function existingClients() {
  render(3, '<p class="eyebrow">Already connected</p><h1>Lucidity, wherever<br>you think.</h1><p class="lead">Add Lucidity to the AI apps you use on this computer. Your account is already connected.</p>' + clientSection + '<div class="actions"><button class="primary" id="add-clients">Connect selected apps <span aria-hidden="true">→</span></button><button class="secondary" id="refresh-clients">Check again</button></div><div id="client-results" aria-live="polite"></div>');
  button('refresh-clients', clientChoices);
  button('add-clients', async () => {
    const selected = selectedClients();
    if(!selected.length) throw new Error('Choose an available app to connect.');
    const result = await request('configure-clients', {clients:selected});
    document.getElementById('client-results').innerHTML = clientResults(result.clients);
    await clientChoices();
  });
  await clientChoices();
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const providerName = id => id === 'codex' ? 'Codex' : 'Claude';
function mark(id, status, detail) {
  const row = document.getElementById('on-' + id); if(!row) return;
  row.className = status; row.querySelector('.tick').setAttribute('aria-label', status === 'done' ? 'On' : status === 'later' ? 'Needs a step from you' : status === 'failed' ? 'Failed' : 'Switching on');
  if(detail) row.querySelector('p').textContent = detail;
}
async function switchOn() {
  const always = state.background ? 'Runs in the background and starts with this computer. Leave it on and reach it from anywhere.' : 'Runs while this terminal stays open.';
  const rows = [
    ['ai', 'Your AI', selected ? providerName(selected) + ' for chat and coding.' : 'Claude or Codex for chat and coding.'],
    ['tasks', 'Tasks and projects', 'Lucid reads and updates them when you ask.'],
    ['memory', 'Memory', 'Lucid remembers what matters. It stays on this computer.'],
    ['automations', 'Automations', 'Briefings, reviews and jobs that run when you choose.'],
    ['team', 'Team collaboration and chat', 'Share projects and talk to your team in Lucidity.'],
    ['apps', 'Lucidity in your AI apps', 'Your tasks inside Claude Code and Codex.'],
    ['always', 'Always on', always],
  ];
  render(3, '<p class="eyebrow" id="on-eyebrow">Switching on</p><h1>Everything,<br>switched on.</h1><p class="lead">All of it comes with Lucidity. You can turn any part off later in Settings.</p><ul class="enable" aria-live="polite">' + rows.map(([id, label, detail]) => '<li id="on-' + id + '"><span class="tick" role="img" aria-label="Waiting"></span><span><strong>' + escape(label) + '</strong><p>' + escape(detail) + '</p></span></li>').join('') + '</ul><div id="after"></div>');
  document.getElementById('cancel').hidden = true;
  const expected = revision;
  const finishing = finished ? Promise.resolve(finished) : request('finish', {provider:selected || undefined});
  finishing.catch(() => {});
  let failed = '';
  for(const [id] of rows) {
    if(expected !== revision) return;
    mark(id, 'working');
    try {
      const [result] = await Promise.all([finishing, wait(id === 'always' ? 300 : 520)]);
      finished = result;
      if(id === 'always' && state.background) await request('start-background');
    } catch(e) { failed = id; mark(id, 'failed'); showError(e); break; }
    if(expected !== revision) return;
    mark(id, ...outcome(id, finished));
  }
  if(failed) {
    document.getElementById('after').innerHTML = '<div class="actions"><button class="primary" id="retry">Try again</button></div><p class="fine">' + (failed === 'always' ? 'Your account and settings are saved. Only the background start needs another try.' : 'Nothing was lost. Try again, or finish another time.') + '</p>';
    button('retry', switchOn);
    if(failed !== 'always') document.getElementById('cancel').hidden = false;
    return;
  }
  setStep(4);
  document.getElementById('on-eyebrow').textContent = 'All set';
  document.getElementById('after').innerHTML = '<div class="card ready"><strong>Open Lucidity on your phone</strong><p>' + (state.background ? 'Wait for this computer to show as ready, then send your first message.' : 'Go to Connect a computer. Once it shows this computer as ready, send your first message.') + '</p></div>' + (state.background ? '<p class="fine">You can close this window. Keep the computer awake and online to reach it from anywhere.</p>' : desktopDownload + '<p class="fine">You can close this browser window. Keep the terminal open for AI to stay available.</p>');
}
function outcome(id, result) {
  if(result.resumed && id !== 'always') return ['done'];
  if(id === 'ai') {
    const name = providerName(result.provider || selected);
    return result.providerReady === false ? ['later', 'Sign in to ' + name + (state.background ? ' from Lucidity Build, Settings, AI accounts.' : ' on this computer, or later from Lucidity Build under Settings, AI accounts.') + ' Everything else works now.'] : ['done', name + ' for chat and coding.'];
  }
  if(id === 'apps') {
    const rows = result.clients || [];
    if(!rows.length) return ['later', 'No Claude Code or Codex found. Run lucidity setup-mcp after you install one.'];
    const added = rows.filter(c => c.status === 'configured').map(c => c.label);
    if(added.length === rows.length) return ['done', 'Added to ' + added.join(' and ') + '.'];
    return ['later', rows.filter(c => c.status !== 'configured').map(c => c.label + ': ' + c.message).join(' ')];
  }
  if(id === 'always' && !state.background) return ['later', 'Runs while this terminal stays open. Close it and Lucidity stops until you run it again.'];
  return ['done'];
}
button('cancel', async () => { revision++; clearTimeout(timer); await request('cancel'); render(0,'<h1>See you when<br>you’re ready.</h1><p class="lead">Setup has stopped. You can keep using Lucidity on your phone and connect this computer later.</p>'); document.getElementById('cancel').hidden = true; });
(async () => {
  try { state = await request('state'); if(state.existing) { if(state.background) { finished = {resumed:true}; switchOn(); } else await existingClients(); } else if(state.code) connect(); else welcome(); }
  catch(e) { showError(e); }
})();
`;

const switchOnStyles = `.enable{list-style:none;margin:26px 0 0;padding:0;display:grid;gap:4px}.enable li{display:flex;align-items:flex-start;gap:14px;padding:10px 0;opacity:.45;transition:opacity .3s}.enable li.working,.enable li.done,.enable li.later,.enable li.failed{opacity:1}.enable strong{font-size:15px;font-weight:600}.enable p{margin:2px 0 0;font-size:13px;color:var(--muted)}.tick{flex-shrink:0;width:24px;height:24px;margin-top:1px;border-radius:50%;border:1.5px solid var(--line);display:grid;place-items:center;font-size:13px;font-weight:700;line-height:1}.working .tick{border-color:var(--line);border-top-color:var(--accent);animation:spin .7s linear infinite}.done .tick{background:var(--good);border-color:var(--good);color:var(--bg);animation:pop .28s ease-out}.done .tick:after{content:'✓'}.later .tick{border-color:var(--muted);color:var(--muted)}.later .tick:after{content:'–'}.failed .tick{border-color:var(--danger);color:var(--danger)}.failed .tick:after{content:'!'}.ready{margin-top:24px;animation:enter .3s ease-out}@keyframes spin{to{transform:rotate(360deg)}}@keyframes pop{0%{transform:scale(.6)}70%{transform:scale(1.12)}100%{transform:scale(1)}}`;

export function localSetupPage(nonce: string) {
  const body = `<main class="frame"><aside class="rail"><span class="tiny">Your computer, connected</span><h2>More room<br>for your ideas.</h2><ol class="steps" aria-label="Setup progress"><li class="active"><b>1</b>Welcome</li><li><b>2</b>Connect account</li><li><b>3</b>Choose AI</li><li><b>4</b>Switch on</li><li><b>5</b>Ready</li></ol><p class="rail-note">A private connection.<br>A familiar helping hand.<br>Everything in its place.</p></aside><section class="content"><div id="stage"><p class="status"><span class="dot"></span>Getting things ready…</p></div><div id="error" class="notice error" role="alert" hidden></div><div class="spacer"></div><button class="secondary" id="cancel" style="align-self:flex-start">Finish another time</button></section></main><template id="art">${setupIllustration}</template>`;
  return setupPage(body, setupScript, nonce, `<style nonce="${nonce}">${switchOnStyles}</style>`);
}
