import { useEffect, useRef, useState, type ComponentProps } from 'react';
import type { QueuedPrompt, QueueMove, Workspace } from '../src/protocol';
import { movableOrder, sameOrder } from '../src/queueOrder';

interface Drag {
  /** The rows on screen. `expected` also holds the hidden ones, which the computer checks. */
  order: string[];
  expected: string[];
  source: number;
  revision?: string;
  pointer?: { id: number; button: HTMLButtonElement };
}

export function useQueueReorder(workspace: Workspace, visible: readonly QueuedPrompt[], enabled: boolean, submit: (move: QueueMove) => void) {
  const list = useRef<HTMLDivElement>(null);
  const point = useRef<{ x: number; y: number } | undefined>(undefined);
  const [drag, setDrag] = useState<Drag>();
  const [destination, setDestination] = useState<number>();
  const expected = enabled && workspace.canReorderQueue && workspace.writable &&
    !workspace.queueChecking && !workspace.queueBlocked && !workspace.reviewRequestId
    ? movableOrder(workspace.queue) : undefined;
  const order = expected && visible.length > 1 ? visible.map(row => row.id) : undefined;
  const active = drag && drag.revision === workspace.conversationRevision && sameOrder(order, drag.order) && sameOrder(expected, drag.expected) ? drag : undefined;

  // Compare to the other rows' midpoints, so wrapped messages have natural drop zones.
  function position(source: number, x: number, y: number, scroll = false) {
    const rows = list.current;
    const panel = rows?.parentElement;
    if (!rows || !panel) return;
    const rect = panel.getBoundingClientRect();
    const top = panel.firstElementChild!.getBoundingClientRect().bottom;
    if (x < rect.left || x > rect.right || y < top || y > rect.bottom) return;
    if (scroll && (y < top + 20 || y > rect.bottom - 20)) panel.scrollTop += y < top + 20 ? -6 : 6;
    let index = 0;
    for (const row of rows.children) {
      if (row === rows.children[source]) continue;
      const { top, height } = row.getBoundingClientRect();
      if (y < top + height / 2) break;
      index++;
    }
    return index;
  }

  useEffect(() => {
    if (!active) { if (drag) setDrag(undefined); return; }
    const cancel = () => setDrag(undefined);
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    let frame = 0;
    function follow() {
      if (point.current && active) setDestination(position(active.source, point.current.x, point.current.y, true));
      frame = requestAnimationFrame(follow);
    }
    const pointer = active.pointer;
    if (pointer) frame = requestAnimationFrame(follow);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
      if (pointer?.button.hasPointerCapture(pointer.id)) pointer.button.releasePointerCapture(pointer.id);
    };
  }, [active, drag]);

  function drop(index?: number) {
    setDrag(undefined);
    if (!active || index === undefined || index === active.source) return;
    const { order, expected, source } = active;
    const beforeId = order.filter((_, i) => i !== source)[index];
    submit({ targetId: order[source], expectedOrder: expected, ...(beforeId ? { beforeId } : {}) });
  }

  function grip(source: number): ComponentProps<'button'> {
    const picked = active?.source === source;
    return {
      disabled: !order || (!!active && !picked),
      'aria-pressed': picked,
      onPointerDown(event) {
        if (!order || !expected || drag || event.button !== 0 || !event.isPrimary) return;
        const button = event.currentTarget;
        button.setPointerCapture(event.pointerId);
        point.current = undefined;
        setDestination(source);
        setDrag({ order, expected, source, revision: workspace.conversationRevision, pointer: { id: event.pointerId, button } });
      },
      onPointerMove(event) {
        if (active?.pointer?.id === event.pointerId) point.current = { x: event.clientX, y: event.clientY };
      },
      onPointerUp(event) {
        if (active?.pointer?.id === event.pointerId) drop(position(source, event.clientX, event.clientY));
      },
      onLostPointerCapture() { if (picked) setDrag(undefined); },
      onPointerCancel() { if (picked) setDrag(undefined); },
      onBlur() { if (picked && !active.pointer) setDrag(undefined); },
      onKeyDown(event) {
        if (!order || !expected || active?.pointer) return;
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          if (picked) drop(destination);
          else {
            setDestination(source);
            setDrag({ order, expected, source, revision: workspace.conversationRevision });
          }
          return;
        }
        if (!picked || destination === undefined) return;
        const last = order.length - 1;
        const next: Record<string, number> = { ArrowUp: destination - 1, ArrowDown: destination + 1, Home: 0, End: last };
        if (!Object.hasOwn(next, event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const index = Math.max(0, Math.min(last, next[event.key]));
        setDestination(index);
        list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
      },
    };
  }

  return {
    list, grip, source: active?.source,
    indicator(index: number) {
      if (!active || index !== destination || index === active.source) return;
      return index < active.source ? 'before' : 'after';
    },
    announcement: active && destination !== undefined
      ? `Position ${destination + 1} of ${active.order.length}. Use arrow keys to move, Space to drop or Escape to cancel.` : '',
  };
}
