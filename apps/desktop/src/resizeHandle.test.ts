import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ResizeHandle } from '../renderer/ResizeHandle';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

for (const direction of ['horizontal', 'vertical'] as const) {
  test(`${direction} divider only resizes during its active primary drag`, async () => {
    const changes: number[] = [];
    const captures = new Set<number>();
    const target = {
      setPointerCapture: (id: number) => captures.add(id),
      hasPointerCapture: (id: number) => captures.has(id),
      releasePointerCapture: (id: number) => captures.delete(id),
    };
    let renderer!: ReactTestRenderer;
    const event = (extra = {}) => ({ currentTarget: target, pointerId: 1, isPrimary: true,
      button: 0, buttons: 1, clientX: 100, clientY: 100, preventDefault() {}, ...extra });
    try {
      await act(async () => { renderer = create(createElement(ResizeHandle, {
        direction, label: 'Resize', value: 240, min: 180, max: 330,
        reverse: direction === 'vertical', onChange: value => changes.push(value),
      })); });
      const handle = renderer.root.findByType('div').props;
      const move = (extra = {}) => handle.onPointerMove(event({ clientX: 120, clientY: 120, ...extra }));
      move({ buttons: 0 });
      handle.onPointerDown(event({ button: 2, buttons: 2 })); move({ buttons: 2 });
      handle.onPointerDown(event({ isPrimary: false })); move();
      assert.deepEqual(changes, [], 'hover, right clicks and secondary pointers cannot start resizing');

      handle.onPointerDown(event());
      move({ pointerId: 2 });
      assert.deepEqual(changes, []);
      move();
      assert.deepEqual(changes, [direction === 'horizontal' ? 260 : 220]);
      move({ buttons: 0 });
      move();
      assert.equal(changes.length, 1, 'a missed pointer-up cannot turn later hover into a drag');
      assert.equal(captures.size, 0);

      for (const end of ['onPointerUp', 'onPointerCancel', 'onLostPointerCapture']) {
        handle.onPointerDown(event());
        if (end === 'onLostPointerCapture') captures.clear();
        handle[end](event()); move();
        assert.equal(changes.length, 1, `${end} ends the drag`);
        assert.equal(captures.size, 0);
      }
      handle.onPointerDown(event());
      move({ clientX: 1000, clientY: 1000 });
      assert.equal(changes.at(-1), direction === 'horizontal' ? 330 : 180);
      handle.onPointerUp(event());
      handle.onKeyDown({ key: 'ArrowRight', preventDefault() {} });
      assert.equal(changes.at(-1), direction === 'horizontal' ? 255 : 225, 'keyboard resizing remains available');
    } finally { await act(async () => renderer?.unmount()); }
  });
}
