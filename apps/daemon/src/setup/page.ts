import { PAIRING_WEB_ORIGIN, setupPage, setupIllustration } from '@lucidity/shared';

export const setupScript = `
let token = new URLSearchParams(location.hash.slice(1)).get('session');
if (token) { sessionStorage.setItem('luciditySetupSession', token); history.replaceState(null, '', '/'); }
token = token || sessionStorage.getItem('luciditySetupSession');
const content = document.getElementById('stage');
const error = document.getElementById('error');
let state = {}, selected = sessionStorage.getItem('luciditySetupProvider'), timer, busy = false, revision = 0;
// clients stays null until the user changes a box, so every detected client starts ticked.
let choices = {tasks:false, scheduledWork:false, clients:null};
try { choices = {...choices, ...JSON.parse(sessionStorage.getItem('luciditySetupChoices') || '{}')}; } catch {}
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
  document.querySelectorAll('.steps li').forEach((li,i) => { li.className = i === step ? 'active' : i < step ? 'done' : ''; li.toggleAttribute('aria-current', i === step); li.querySelector('b').textContent = i < step ? '✓' : String(i+1); });
  content.innerHTML = '<div class="section">' + html + '</div>';
  const title = content.querySelector('h1'); if(title) { title.tabIndex = -1; title.focus({preventScroll:true}); }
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
  button('continue', async () => preferences());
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
function backgroundSetup(rows = [], signIn = '') {
  render(4, '<p class="eyebrow">Account connected</p><h1>Keep Lucidity<br>within reach.</h1><p class="lead">Start Lucidity when you sign in to this computer. It can keep working after you close the app or browser, without an open terminal.</p><div class="notice">For phone control, keep this computer awake, online and signed in. Background updates finish active work before restarting the agent.</div>' + signIn + clientResults(rows) + '<div class="actions"><button class="primary" id="start-background">Enable background startup</button></div><p class="fine">If startup fails, your account and preferences stay saved. You can retry here.</p>');
  button('start-background', async () => {
    const control = document.getElementById('start-background');
    control.textContent = 'Setting up background startup…';
    try {
      await request('start-background');
      render(4, '<div class="seal" aria-hidden="true">✓</div><p class="eyebrow">Background startup enabled</p><h1>Ready when<br>you sign in.</h1><p class="lead">Lucidity has been asked to start on this computer and will start again when you sign in.</p><div class="card"><strong>Open Lucidity on your phone</strong><p>Wait for this computer to show as ready before sending work.</p></div>' + desktopDownload + '<p class="fine">You can close this browser and the setup terminal. Keep the computer awake, online and signed in for phone control.</p>');
      document.getElementById('cancel').hidden = true;
    } finally { if(control.isConnected) control.textContent = 'Enable background startup'; }
  });
}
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
async function preferences() {
  render(3, '<p class="eyebrow">Make it yours</p><h1>A little help.<br>On your terms.</h1><p class="lead">Choose what Lucid can help with.</p><label class="card checkrow"><input type="checkbox" id="tasks"><span><strong>Help with my tasks</strong><p>Let Lucid read and change your tasks, projects and comments when you ask.</p></span></label><label class="card checkrow"><input type="checkbox" id="schedules"><span><strong>A daily rhythm</strong><p>Enable the 8am briefing, weekly review, journal processing and reminders. AI jobs use your provider allowance.</p></span></label><p class="fine">Local folders and repositories stay private until you grant access.</p>' + clientSection + '<div class="notice">' + (state.background ? 'Next, enable background startup so Lucidity can keep working without an open terminal.' : 'For this preview, keep the terminal open while using AI. Closing your browser is fine. Background startup comes next.') + '</div><div class="actions"><button class="primary" id="finish">Finish setup <span aria-hidden="true">→</span></button><button class="secondary" id="back">Back</button></div>');
  for(const [id, field] of [['tasks','tasks'],['schedules','scheduledWork']]) { const input=document.getElementById(id); input.checked=choices[field] === true; input.onchange=()=>{choices[field]=input.checked;sessionStorage.setItem('luciditySetupChoices',JSON.stringify(choices));}; }
  button('back', providers);
  button('finish', async () => {
    const result = await request('finish', {provider:selected || undefined,tasks:document.getElementById('tasks').checked,scheduledWork:document.getElementById('schedules').checked,clients:selectedClients()});
    const signIn = result.providerReady === false ? '<div class="notice">AI is not signed in yet. Open Lucidity Build, go to Settings, AI accounts and sign in to ' + (result.provider === 'codex' ? 'Codex' : 'Claude') + '. Everything else works now.</div>' : '';
    if(result.backgroundPending) return backgroundSetup(result.clients || [], signIn);
    render(4, '<div class="seal" aria-hidden="true">✓</div><p class="eyebrow">Setup complete</p><h1>A clearer day<br>starts here.</h1><p class="lead">Your account and preferences are saved. Lucidity is starting on this computer.</p><div class="card"><strong>Open Lucidity on your phone</strong><p>Go to Connect a computer. Once it shows this computer as ready, send your first message.</p></div>' + signIn + clientResults(result.clients || []) + desktopDownload + '<p class="fine">You can close this browser window. Keep the terminal open for AI to remain available.</p>');
    document.getElementById('cancel').hidden = true;
  });
  try { await clientChoices(); } catch(e) { document.getElementById('clients').textContent = 'Could not check your apps. You can add them later with lucidity setup-mcp.'; }
}
button('cancel', async () => { revision++; clearTimeout(timer); await request('cancel'); render(0,'<h1>See you when<br>you’re ready.</h1><p class="lead">Setup has stopped. You can keep using Lucidity on your phone and connect this computer later.</p>'); document.getElementById('cancel').hidden = true; });
(async () => {
  try { state = await request('state'); if(state.existing) { if(state.background) backgroundSetup(); else await existingClients(); } else if(state.code) connect(); else welcome(); }
  catch(e) { showError(e); }
})();
`;

export function localSetupPage(nonce: string) {
  const body = `<main class="frame"><aside class="rail"><span class="tiny">Your computer, connected</span><h2>More room<br>for your ideas.</h2><ol class="steps" aria-label="Setup progress"><li class="active"><b>1</b>Welcome</li><li><b>2</b>Connect account</li><li><b>3</b>Choose AI</li><li><b>4</b>Make it yours</li><li><b>5</b>Ready</li></ol><p class="rail-note">A private connection.<br>A familiar helping hand.<br>Everything in its place.</p></aside><section class="content"><div id="stage"><p class="status"><span class="dot"></span>Getting things ready…</p></div><div id="error" class="notice error" role="alert" hidden></div><div class="spacer"></div><button class="secondary" id="cancel" style="align-self:flex-start">Finish another time</button></section></main><template id="art">${setupIllustration}</template>`;
  return setupPage(body, setupScript, nonce);
}
