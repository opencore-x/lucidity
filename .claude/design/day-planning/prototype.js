/* This prototype uses local fixtures. It never records audio or calls Lucidity. */
const dialog = document.querySelector('#prototype');
const stage = document.querySelector('#stage');
const phone = document.querySelector('.demo-phone');
const storageKey = 'lucidity-day-planning-wireframe-v1';
const example =
  'Review the Jaquar changes first. Then work on Lucidity task 37. And call Nitin before lunch.';
const directions = {
  a: 'Open space',
  b: 'The big question',
  c: 'One thing first',
};
let state = {
  direction: 'a',
  screen: 'capture',
  draft: '',
  items: [],
  planned: false,
};
let voiceTimer;
let speaking = false;
let samplePosition = 0;
try {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  if (saved && typeof saved.draft === 'string' && Array.isArray(saved.items))
    state = { ...state, ...saved };
} catch {
  /* Browsers without storage still support the walkthrough. */
}

const icon = (name, cls = '') =>
  '<svg class="icon ' +
  cls +
  '" aria-hidden="true"><use href="#' +
  name +
  '"/></svg>';
const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ],
  );
const primary = (text, action, disabled = false) =>
  '<button class="primary" data-action="' +
  action +
  '"' +
  (disabled ? ' disabled' : '') +
  '>' +
  text +
  '</button>';
const nav = (back, label, action = 'capture') =>
  '<div class="stage-nav"><button data-action="' +
  action +
  '">' +
  icon('arrow', 'back-arrow') +
  back +
  '</button><span class="stage-label">' +
  label +
  '</span></div>';
function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {}
}
function stopVoice() {
  clearInterval(voiceTimer);
  voiceTimer = undefined;
  speaking = false;
}
function transition(screen) {
  stopVoice();
  state.screen = screen;
  save();
  render();
  stage.scrollTop = 0;
  stage.focus();
}
function capture(typing = false) {
  transition('capture');
  if (typing) {
    stage.querySelector('textarea').focus();
  } else if (!state.draft.trim()) {
    samplePosition = 0;
    runVoice();
  }
  updateVoiceUi();
}
function runVoice() {
  speaking = true;
  updateVoiceUi();
  const words = example.split(' ');
  voiceTimer = setInterval(() => {
    if (samplePosition >= words.length) {
      stopVoice();
      updateVoiceUi();
      return;
    }
    state.draft = words.slice(0, ++samplePosition).join(' ');
    stage.querySelector('textarea').value = state.draft;
    stage.querySelector('[data-action="review"]').disabled = false;
    save();
  }, 160);
}
function updateVoiceUi() {
  const status = stage.querySelector('.capture-status');
  if (!status) return;
  status.classList.toggle('paused', !speaking);
  stage.querySelector('#voice-label').textContent = speaking
    ? 'Listening…'
    : 'Take your time.';
  stage.querySelector('[data-action="pause"]').textContent = speaking
    ? 'Ⅱ'
    : '▶';
  stage
    .querySelector('[data-action="pause"]')
    .setAttribute(
      'aria-label',
      speaking ? 'Pause simulated speech' : 'Resume simulated speech',
    );
  stage.querySelector('[data-action="pause"]').disabled =
    !speaking && (state.draft === example || !example.startsWith(state.draft));
}
function suggestItems() {
  // Matching is deliberately limited to these sample tasks, not an AI implementation.
  const chunks = state.draft
    .split(/[.\n;]+/)
    .map((text) => text.trim())
    .filter(Boolean);
  const seen = new Set();
  state.items = chunks
    .map((text, index) => {
      let item;
      if (/jaquar/i.test(text))
        item = {
          id: 'jaquar',
          title: 'Review the Jaquar changes',
          source: 'Jaquar · #214',
          linked: true,
        };
      else if (/\b37\b|time block/i.test(text))
        item = {
          id: 'lucidity',
          title: 'Time blocking',
          source: 'Lucidity · #37',
          linked: true,
        };
      else if (/nitin/i.test(text))
        item = {
          id: 'nitin',
          title: 'Call Nitin before lunch',
          source: 'New task · Inbox',
          linked: false,
        };
      else
        item = {
          id: 'new-' + index,
          title: text.replace(/^(and|then)\s+/i, ''),
          source: 'New task · Inbox',
          linked: false,
        };
      item.focus = /first|important|priority/i.test(text);
      item.done = false;
      if (seen.has(item.id)) return null;
      seen.add(item.id);
      return item;
    })
    .filter(Boolean);
  const firstFocus = state.items.find((item) => item.focus) || state.items[0];
  state.items.forEach((item) => {
    item.focus = item === firstFocus;
  });
  transition('review');
}
function renderCapture() {
  return (
    nav('Welcome', 'MAKE A LITTLE SPACE', 'close') +
    '<h3>What’s on<br>your mind?</h3><p class="stage-intro">Talk it through, in any order.<br>We’ll help you find the tasks in it.</p>' +
    '<label class="sr-only" for="draft">Your thoughts for today</label><textarea id="draft" class="capture-text" placeholder="Today I want to…">' +
    escapeHtml(state.draft) +
    '</textarea>' +
    '<button class="inline-link" data-action="example">Try the example about Jaquar, #37 and Nitin</button>' +
    '<div class="capture-status paused"><span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span><span id="voice-label">Take your time.</span></div>' +
    '<div class="capture-controls"><button class="pause-button" data-action="pause" aria-label="Resume simulated speech">▶</button>' +
    primary('Review my plan ' + icon('arrow'), 'review', !state.draft.trim()) +
    '</div><p class="draft-saved">Your draft stays here if you step away.</p>'
  );
}
function renderReview() {
  const rows = state.items
    .map(
      (item) =>
        '<article class="review-item"><div class="item-meta">' +
        (item.linked ? icon('link') : '+') +
        escapeHtml(item.source) +
        '</div>' +
        (item.linked
          ? '<p class="review-title">' + escapeHtml(item.title) + '</p>'
          : '<input class="review-title" aria-label="New task title" data-title="' +
            item.id +
            '" value="' +
            escapeHtml(item.title) +
            '" placeholder="Name this task">') +
        '<div class="item-actions"><button class="focus-action" data-action="focus" data-id="' +
        item.id +
        '" aria-pressed="' +
        item.focus +
        '">' +
        icon('sun') +
        (item.focus ? 'My main focus' : 'Make this my focus') +
        '</button><button data-action="remove" data-id="' +
        item.id +
        '" aria-label="Remove ' +
        escapeHtml(item.title || 'new task') +
        ' from plan">Remove</button></div></article>',
    )
    .join('');
  return (
    nav('My thoughts', 'A FIRST DRAFT') +
    '<h3>Does this<br>feel right?</h3><p class="stage-intro">Here’s a starting point from what you said.<br>Keep what fits. Change what doesn’t.</p><div class="review-list">' +
    rows +
    '</div>' +
    '<button class="inline-link" data-action="add">+ Add something else</button><p class="review-footnote">Linked tasks keep their project and deadline.<br>This is your personal plan for today.</p><div class="stage-bottom">' +
    primary('Use this plan ' + icon('arrow'), 'use', !canUsePlan()) +
    '<button class="text-button" data-action="capture">Back to my thoughts</button></div>'
  );
}
function canUsePlan() {
  return (
    state.items.length > 0 && state.items.every((item) => item.title.trim())
  );
}
function checkRow(item) {
  return (
    '<button class="task-check" aria-label="' +
    (item.done ? 'Reopen ' : 'Complete ') +
    escapeHtml(item.title) +
    '" aria-pressed="' +
    item.done +
    '" data-action="check" data-id="' +
    item.id +
    '"><span class="check-circle">' +
    icon('check') +
    '</span><span><span class="task-name">' +
    escapeHtml(item.title) +
    '</span><span class="task-source">' +
    escapeHtml(item.source.replace('New task · ', '')) +
    '</span></span></button>'
  );
}
function renderDay() {
  const focus = state.items.find((item) => item.focus);
  const rest = state.items.filter((item) => !item.focus);
  const complete = state.items.filter((item) => item.done).length;
  return (
    '<div class="stage-nav"><span>Sunday, 27 September</span><button data-action="review-existing">Edit plan</button></div><h3>Your day,<br>a little clearer.</h3><p class="stage-intro">There’s room to change your mind.</p>' +
    (focus
      ? '<div class="plan-focus"><span class="eyebrow">MY MAIN FOCUS</span>' +
        checkRow(focus) +
        '</div>'
      : '') +
    '<div class="section-caption"><span>' +
    (rest.length ? 'Also on my mind' : 'My plan') +
    '</span><span>' +
    complete +
    ' of ' +
    state.items.length +
    ' done</span></div><div class="plan-list">' +
    rest.map(checkRow).join('') +
    '</div>' +
    '<div class="due-teaser"><button data-action="today">Due today <span>1 ' +
    icon('arrow') +
    '</span></button><p>Send the weekly update</p></div>' +
    '<div class="stage-bottom">' +
    primary('Edit my plan', 'review-existing') +
    '<p class="draft-saved">A plan for today. Your deadlines stay the same.</p></div>'
  );
}
function renderToday() {
  return (
    nav(
      state.planned ? 'My plan' : 'Welcome',
      'YOUR TASKS',
      state.planned ? 'day' : 'close',
    ) +
    '<h3>Today</h3><p class="stage-intro">Sunday, 27 September</p>' +
    '<div class="section-caption due-label"><span>Due today</span><span>1</span></div><div class="plan-list"><div class="task-check"><span class="check-circle"></span><span><span class="task-name">Send the weekly update</span><span class="task-source">OpenCore · #86</span></span></div></div>' +
    '<div class="due-teaser"><div class="section-caption"><span>Overdue</span><span>1</span></div><div class="task-check"><span class="check-circle"></span><span><span class="task-name">Review the draft proposal</span><span class="task-source">Inbox · Yesterday</span></span></div></div>' +
    '<p class="notice">Choose what you want to work on today, including tasks without a deadline.</p><div class="stage-bottom">' +
    primary(
      state.planned ? 'Back to my plan' : icon('mic') + ' Plan my day',
      state.planned ? 'day' : 'start-voice',
    ) +
    '</div>'
  );
}
function render() {
  phone.className =
    'phone demo-phone' +
    (state.direction === 'b'
      ? ' dark'
      : state.direction === 'c'
        ? ' peach'
        : '');
  document.querySelector('#prototype-title').textContent =
    directions[state.direction] + ' · Interactive wireframe';
  document.querySelector('#demo-caption').textContent =
    state.screen === 'day'
      ? 'Next app launch opens here · Sample tasks only'
      : 'Sample content · Voice and task matching are simulated';
  stage.innerHTML =
    state.screen === 'capture'
      ? renderCapture()
      : state.screen === 'review'
        ? renderReview()
        : state.screen === 'day'
          ? renderDay()
          : renderToday();
  const bottom = stage.querySelector('.stage-bottom');
  if (bottom) {
    const content = document.createElement('div');
    content.className = 'stage-content';
    while (stage.firstChild && stage.firstChild !== bottom)
      content.append(stage.firstChild);
    stage.prepend(content);
  }
  if (state.screen === 'capture') updateVoiceUi();
}
document.querySelectorAll('[data-open]').forEach((button) =>
  button.addEventListener('click', () => {
    state.direction = button.dataset.open;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    if (button.dataset.stage === 'today') transition('today');
    else capture(button.dataset.stage === 'type');
  }),
);
function close() {
  stopVoice();
  save();
  dialog.close();
}
document.querySelector('#close-prototype').addEventListener('click', close);
dialog.addEventListener('close', () => {
  stopVoice();
  save();
  document.body.style.overflow = '';
});
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) close();
});
stage.addEventListener('input', (event) => {
  if (event.target.id === 'draft') {
    stopVoice();
    state.draft = event.target.value;
    updateVoiceUi();
    stage.querySelector('[data-action="review"]').disabled =
      !state.draft.trim();
  }
  if (event.target.dataset.title) {
    state.items.find((item) => item.id === event.target.dataset.title).title =
      event.target.value;
    stage.querySelector('[data-action="use"]').disabled = !canUsePlan();
  }
  save();
});
stage.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'close') close();
  else if (action === 'capture') capture(true);
  else if (action === 'start-voice') capture(false);
  else if (action === 'example') {
    stopVoice();
    state.draft = example;
    save();
    render();
  } else if (action === 'pause') {
    if (speaking) stopVoice();
    else if (example.startsWith(state.draft) && state.draft !== example) {
      samplePosition = state.draft.trim()
        ? state.draft.trim().split(/\s+/).length
        : 0;
      runVoice();
    }
    updateVoiceUi();
  } else if (action === 'review') suggestItems();
  else if (action === 'review-existing') transition('review');
  else if (action === 'focus') {
    state.items.forEach((item) => {
      item.focus = item.id === button.dataset.id;
    });
    save();
    render();
  } else if (action === 'remove') {
    state.items = state.items.filter((item) => item.id !== button.dataset.id);
    save();
    render();
  } else if (action === 'add') {
    state.items.push({
      id: 'new-' + Date.now(),
      title: '',
      source: 'New task · Inbox',
      linked: false,
      focus: false,
      done: false,
    });
    save();
    render();
    stage.querySelector('.review-item:last-child input').focus();
  } else if (action === 'use' && canUsePlan()) {
    state.planned = true;
    transition('day');
  } else if (action === 'check') {
    const item = state.items.find((item) => item.id === button.dataset.id);
    item.done = !item.done;
    save();
    render();
  } else if (action === 'day' || action === 'today') transition(action);
});
