import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ThinkingOrb } from '../renderer/ThinkingOrb';
import { ChatActivity } from '../renderer/ChatActivity';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame ??= () => 0;
globalThis.cancelAnimationFrame ??= () => {};

test('background wait uses a neutral still orb and the daemon label until live work resumes', async t => {
  const base = { tools: [{ name: 'Bash', afterChars: 0 }], hasText: true, startedAt: Date.now() - 4000 };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(React.createElement(ChatActivity, base)); });
  t.after(() => act(async () => view.unmount()));

  const update = (props: Partial<React.ComponentProps<typeof ChatActivity>>) =>
    act(async () => view.update(React.createElement(ChatActivity, { ...base, ...props })));
  const orb = () => view.root.find(node => typeof node.type === 'function' && node.type.name === 'ThinkingOrb').props;
  const label = () => view.root.findByProps({ role: 'status' }).props['aria-label'];
  const elapsed = () => view.root.findAllByProps({ className: 'activity-elapsed' }).length;
  const waitingOnJob = 'The upload is still running.';
  const otherWait = 'New messages run after it.';
  for (const text of [waitingOnJob, otherWait]) {
    await update({ waitingOnJob: text });
    assert.deepEqual(orb(), { state: 'searching', paused: true });
    assert.equal(label(), text);
    assert.equal(elapsed(), 0);
  }

  await update({ waitingOnJob, paused: true });
  assert.equal(label(), 'Needs you');
  await update({ waitingOnJob, compacting: true });
  assert.equal(label(), 'Compacting context');
  assert.equal(orb().paused, false);
  await update({ waitingOnJob, retrying: { attempt: 1, maxRetries: 3, retryInMs: 5000, kind: 'connection', provider: 'claude' } });
  assert.match(label(), /retry/i);
  assert.equal(orb().paused, false);

  await update({});
  assert.deepEqual(orb(), { state: 'solving', paused: false });
  assert.equal(label(), 'Lucid is working');
  assert.equal(elapsed(), 1);
});

async function setup(t: TestContext, reduced = false) {
  let clock = 0, sequence = 0, commits = 0, drawings = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const media = Object.assign(new EventTarget(), { matches: reduced });
  const win = Object.assign(new EventTarget(), { devicePixelRatio: 3, matchMedia: () => media });
  const observers = new Set<{ callback: IntersectionObserverCallback }>();
  class Observer {
    constructor(public callback: IntersectionObserverCallback) { observers.add(this); }
    observe() {}
    disconnect() { observers.delete(this); }
  }
  const restoreGlobals: (() => void)[] = [];
  for (const [key, value] of Object.entries({ document: doc, window: win, IntersectionObserver: Observer })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restoreGlobals.push(() => { if (original) Object.defineProperty(globalThis, key, original); else Reflect.deleteProperty(globalThis, key); });
  }
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(globalThis, 'requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; });
  t.mock.method(globalThis, 'cancelAnimationFrame', (id: number) => frames.delete(id));
  const context = { fillStyle: '', beginPath() {}, arc() {}, fill() {}, setTransform() {}, clearRect() { drawings++; } };
  const canvas = { width: 20, height: 20, getContext: () => context };
  const render = (props: React.ComponentProps<typeof ThinkingOrb>) => React.createElement(React.Profiler,
    { id: 'orb', onRender: () => { commits++; } }, React.createElement(ThinkingOrb, props));
  let root!: ReactTestRenderer;
  await act(async () => { root = create(render({}), { createNodeMock: () => canvas }); });
  t.after(async () => {
    try { await act(async () => root.unmount()); }
    finally { restoreGlobals.forEach(restore => restore()); }
  });
  return {
    drawings: () => drawings, commits: () => commits, pending: () => frames.size,
    observers: () => observers.size, canvas,
    frame: async (hz = 60) => {
      clock += 1000 / hz;
      const pending = [...frames.values()]; frames.clear();
      await act(async () => pending.forEach(callback => callback(clock)));
    },
    visible: async (visible: boolean) => {
      await act(async () => observers.forEach(observer => observer.callback(
        [{ isIntersecting: visible } as IntersectionObserverEntry], observer as unknown as IntersectionObserver)));
    },
    hidden: async (hidden: boolean) => { doc.hidden = hidden; await act(async () => { doc.dispatchEvent(new Event('visibilitychange')); }); },
    reduced: async (reduce: boolean) => { media.matches = reduce; await act(async () => { media.dispatchEvent(new Event('change')); }); },
    update: async (props: React.ComponentProps<typeof ThinkingOrb>) => { await act(async () => root.update(render(props))); },
    unmount: async () => { await act(async () => root.unmount()); },
  };
}

test('600 display frames animate the canvas with zero extra React commits and bounded drawing', async t => {
  const orb = await setup(t);
  await orb.visible(true);
  const commits = orb.commits(), drawings = orb.drawings();
  for (let i = 0; i < 600; i++) await orb.frame();
  assert.equal(orb.commits(), commits, 'animation must not render the React subtree');
  assert.ok(orb.drawings() - drawings >= 299 && orb.drawings() - drawings <= 301);
  assert.equal(orb.pending(), 1);
  assert.equal(orb.canvas.width, 40, 'cap backing pixels on high-density displays');
  const beforeFast = orb.drawings();
  for (let i = 0; i < 120; i++) await orb.frame(120);
  assert.ok(orb.drawings() - beforeFast <= 31, '120 Hz displays must not quadruple painting');
});

test('offscreen, hidden, reduced-motion and paused orbs stop their loop and clean up', async t => {
  const orb = await setup(t);
  assert.equal(orb.pending(), 0, 'wait for actual viewport visibility');
  await orb.visible(true); await orb.frame();
  await orb.visible(false);
  const offscreen = orb.drawings(); await orb.frame();
  assert.equal(orb.drawings(), offscreen);
  await orb.visible(true); await orb.hidden(true);
  const hidden = orb.drawings(); await orb.frame();
  assert.equal(orb.pending(), 0); assert.equal(orb.drawings(), hidden);
  await orb.hidden(false); await orb.hidden(false);
  assert.equal(orb.pending(), 1, 'resume only one loop');
  await orb.reduced(true);
  const still = orb.drawings(); await orb.frame();
  assert.equal(orb.pending(), 0); assert.equal(orb.drawings(), still);
  await orb.reduced(false);
  await orb.update({ state: 'searching', paused: true }); await orb.visible(true);
  const paused = orb.drawings(); await orb.frame();
  assert.equal(orb.pending(), 0); assert.equal(orb.drawings(), paused);
  await orb.update({ state: 'solving' }); await orb.visible(true);
  assert.equal(orb.pending(), 1);
  await orb.unmount();
  assert.equal(orb.pending(), 0); assert.equal(orb.observers(), 0);
});

test('reduced-motion mounts paint a still without scheduling animation', async t => {
  const orb = await setup(t, true); await orb.visible(true);
  const still = orb.drawings();
  for (let i = 0; i < 60; i++) await orb.frame();
  assert.ok(still > 0); assert.equal(orb.drawings(), still); assert.equal(orb.pending(), 0);
});
