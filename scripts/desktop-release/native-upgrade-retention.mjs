import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { desktopRequest } from './rehearsal/flow.mjs';
import { until } from './rehearsal/page.mjs';

const draftSelector = 'section[aria-label="Tasks workspace"]:not([hidden]) form[aria-label="Quick add task"] input[aria-label="New task"]';

async function openDraft(app, wait) {
  await wait(() => app.evaluate(() => {
    const buttons = [...document.querySelectorAll('.mode-switcher button')].filter(button =>
      button.textContent.trim() === 'Tasks' && button.getClientRects().length > 0);
    if (buttons.length !== 1 || buttons[0].disabled) return false;
    if (buttons[0].getAttribute('aria-pressed') === 'true') return true;
    buttons[0].click();
    return false;
  }));
  await wait(() => app.evaluate(selector => {
    if (document.querySelector(selector)) return true;
    const button = document.querySelector('section[aria-label="Tasks workspace"]:not([hidden]) .tasks-new-task');
    if (button && !button.disabled && button.getAttribute('aria-expanded') === 'false') button.click();
    return false;
  }, draftSelector));
}

const readDraft = app => app.evaluate(selector => document.querySelector(selector)?.value, draftSelector);

async function editDraft(app, expected, text, wait) {
  const focused = await app.evaluate((selector, expected, clear) => {
    const input = document.querySelector(selector);
    if (!(input instanceof HTMLInputElement) || input.disabled || input.value !== expected) return false;
    input.focus();
    if (clear) input.select();
    return document.activeElement === input;
  }, draftSelector, expected, text === '');
  assert(focused, 'Refuse to change a different task draft');
  if (text) await app.insertText(text);
  else await app.eraseSelection();
  await wait(async () => await readDraft(app) === text);
}

async function requirePairing(request, scope) {
  const view = await request('connection');
  assert(view.auth === 'signed-in' && view.account?.id === scope.account && view.device?.id === scope.device &&
    view.localComputerId === scope.computer && view.presence?.computer?.id === scope.computer &&
    view.presence.computer.pairedAt === scope.pairedAt && view.connected && view.presence.daemonConnected &&
    view.workReady === true && view.presence.runtime?.managedUpdates === 1 &&
    (!scope.daemon || view.presence.runtime.appVersion === scope.daemon),
  'Retention requires the same authenticated, ready Desktop and local daemon');
  return view;
}

async function readSettings(request, scope) {
  await requirePairing(request, scope);
  const settings = await request('computerSettings');
  assert(settings?.computerId === scope.computer && typeof settings.config?.batchInstructions === 'string' &&
    settings.config.batchInstructions.trim().length > 0, 'The paired daemon does not expose editable batch instructions');
  await requirePairing(request, scope);
  return settings.config;
}

async function saveInstructions(request, scope, expected, text, wait) {
  const view = await requirePairing(request, scope);
  if (view.presence.readOnly !== false) {
    await request('takeControl');
    await wait(async () => (await requirePairing(request, scope)).presence.readOnly === false);
  }
  const saved = await request('saveComputerSettings', {
    computerId: scope.computer, expected, patch: { batchInstructions: text }, restart: false,
  });
  assert(saved?.computerId === scope.computer && saved.config?.batchInstructions === text &&
    !saved.needsRestart && !saved.restarting, 'The paired daemon did not acknowledge the live settings write');
}

// Write through the Tasks UI and the same guarded RPC as Computer Settings.
// The scenario never submits the draft, runs a code turn, or reads raw credentials.
export function upgradeRetention({ wait = until } = {}) {
  const marker = `Desktop upgrade retention ${randomUUID()}`;
  let previousInstructions;
  let startedDraft = false;
  return {
    async prepare(app, scope) {
      const request = desktopRequest(app);
      const before = await readSettings(request, scope);
      assert(before.batchInstructions !== marker, 'The daemon already has the test value');
      await openDraft(app, wait);
      assert(await readDraft(app) === '', 'The disposable profile already has a task draft');
      previousInstructions = before.batchInstructions;
      await saveInstructions(request, scope, before, marker, wait);
      assert((await readSettings(request, scope)).batchInstructions === marker, 'The daemon did not retain the saved setting');
      startedDraft = true;
      await editDraft(app, '', marker, wait);
    },
    async verify(app, scope) {
      assert(startedDraft && previousInstructions !== undefined, 'Baseline retention state was never prepared');
      const request = desktopRequest(app);
      await requirePairing(request, scope);
      await openDraft(app, wait);
      assert(await readDraft(app) === marker, 'The upgraded Desktop did not restore the unsent task draft');
      assert((await readSettings(request, scope)).batchInstructions === marker,
        'The upgraded daemon did not restore the saved setting');
    },
    async cleanup(app, scope) {
      if (!startedDraft && previousInstructions === undefined) return;
      const request = desktopRequest(app);
      try {
        if (startedDraft) {
          await requirePairing(request, scope);
          await openDraft(app, wait);
          if (await readDraft(app) !== '') await editDraft(app, marker, '', wait);
        }
      } finally {
        if (previousInstructions !== undefined) {
          const current = await readSettings(request, scope);
          if (current.batchInstructions !== previousInstructions) {
            assert(current.batchInstructions === marker, 'Refuse to overwrite another daemon settings change');
            await saveInstructions(request, scope, current, previousInstructions, wait);
            assert((await readSettings(request, scope)).batchInstructions === previousInstructions,
              'The daemon setting could not be restored');
          }
        }
      }
    },
  };
}
