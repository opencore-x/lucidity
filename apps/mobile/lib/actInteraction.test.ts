import assert from 'node:assert/strict';
import test from 'node:test';
import { useActStore } from '../stores/actStore';

test('follow-ups stay in Chat and closing restores Fast without another mode choice', () => {
  const store = useActStore;
  store.getState().close();
  store.getState().press();
  assert.equal(store.getState().target, 'act');
  store.getState().setTarget('ask');
  store.getState().press();
  assert.equal(store.getState().target, 'ask');
  store.getState().close();
  store.getState().press();
  assert.equal(store.getState().target, 'act');
  store.getState().close();
  const presses = store.getState().presses;
  store.getState().chat();
  assert.equal(store.getState().target, 'ask');
  assert.equal(store.getState().presses, presses + 1);
  store.getState().close();
});
