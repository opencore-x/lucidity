import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { useToastStore } from './toastStore';

afterEach(() => useToastStore.getState().hideToast());

test('settings dismisses the toast and runs only its action once', () => {
  let undo = 0;
  let settings = 0;
  useToastStore.getState().showToast('Worktree archived', () => undo++, {
    onSettings: () => settings++,
  });
  useToastStore.getState().handleSettings();
  useToastStore.getState().handleSettings();
  assert.equal(settings, 1);
  assert.equal(undo, 0);
  assert.equal(useToastStore.getState().visible, false);
  assert.equal(useToastStore.getState().timerId, null);
});

test('Undo clears the settings action without opening it', () => {
  let undo = 0;
  let settings = 0;
  useToastStore.getState().showToast('Worktree archived', () => undo++, {
    onSettings: () => settings++,
  });
  useToastStore.getState().handleUndo();
  useToastStore.getState().handleSettings();
  assert.equal(undo, 1);
  assert.equal(settings, 0);
});

test('a subsequent ordinary toast cannot retain a previous settings action', () => {
  let settings = 0;
  let undo = 0;
  useToastStore.getState().showToast('Worktree archived', () => {}, {
    onSettings: () => settings++,
  });
  useToastStore.getState().showToast('Task deleted', () => undo++);
  assert.equal(useToastStore.getState().onSettings, null);
  useToastStore.getState().handleUndo();
  assert.equal(settings, 0);
  assert.equal(undo, 1);
});


test('custom action opens the restored chat once and resets to Undo for the next toast', () => {
  let opened = 0;
  const store = () => useToastStore.getState();
  store().showToast('Worktree restored', () => opened++, { actionLabel: 'Open chat' });
  assert.equal(store().actionLabel, 'Open chat');
  assert.equal(store().onSettings, null);
  store().handleUndo();
  store().handleUndo();
  assert.equal(opened, 1);
  assert.equal(store().visible, false);
  store().showToast('Task deleted', () => {});
  assert.equal(store().actionLabel, 'Undo');
});
