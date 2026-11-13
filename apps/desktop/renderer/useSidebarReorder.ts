import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';

export function orderedIds(ids: string[], saved: string[] = []) {
  const rank = new Map(saved.map((id, index) => [id, index]));
  return [...ids].sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity));
}

export function moveItem(ids: string[], source: string, target: string, after: boolean) {
  if (source === target || !ids.includes(source) || !ids.includes(target)) return ids;
  const next = ids.filter(id => id !== source);
  next.splice(next.indexOf(target) + Number(after), 0, source);
  return next;
}

export function useSidebarReorder(onReorder: (scope: string | undefined, ids: string[]) => void) {
  type Drag = { scope?: string; id: string; preview?: string[] };
  const drag = useRef<Drag | undefined>(undefined);
  const [preview, setPreview] = useState<Drag>();
  const nodes = useRef(new Map<string, HTMLElement>());
  const positions = useRef(new Map<string, number>());
  const animations = useRef(new Map<string, Animation>());
  const dragFrame = useRef<number | undefined>(undefined);
  const keyFor = (scope: string | undefined, id: string) => JSON.stringify([scope, id]);
  const [announcement, announce] = useState('');
  const capture = (scope: string | undefined) => {
    positions.current.clear();
    for (const [key, node] of nodes.current) {
      if (JSON.parse(key)[0] === (scope ?? null)) positions.current.set(key, node.getBoundingClientRect().top);
    }
    for (const animation of animations.current.values()) animation.cancel();
    animations.current.clear();
  };
  useLayoutEffect(() => {
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const [key, top] of positions.current) {
        const node = nodes.current.get(key);
        if (!node) continue;
        const offset = top - node.getBoundingClientRect().top;
        if (Math.abs(offset) > 1) animations.current.set(key, node.animate(
          [{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }],
          { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' },
        ));
      }
    }
    positions.current.clear();
  });
  useLayoutEffect(() => () => {
    if (dragFrame.current !== undefined) cancelAnimationFrame(dragFrame.current);
    for (const animation of animations.current.values()) animation.cancel();
  }, []);
  const clear = () => {
    if (dragFrame.current !== undefined) cancelAnimationFrame(dragFrame.current);
    if (drag.current) capture(drag.current.scope);
    drag.current = undefined; setPreview(undefined);
  };
  const order = (scope: string | undefined, ids: string[]) => preview?.scope === scope && preview?.preview
    ? orderedIds(ids, preview.preview) : ids;
  const props = (scope: string | undefined, id: string, ids: string[], label: string) => ({
    draggable: true,
    'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    onDragStart(event: DragEvent<HTMLElement>) {
      drag.current = { scope, id };
      // Let Chromium capture the full block before hiding its original contents.
      dragFrame.current = requestAnimationFrame(() => setPreview(drag.current));
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-lucidity-sidebar', id);
      const block = nodes.current.get(keyFor(scope, id));
      if (block) {
        const bounds = block.getBoundingClientRect();
        event.dataTransfer.setDragImage(block, event.clientX - bounds.left, event.clientY - bounds.top);
      }
      event.stopPropagation();
    },
    onDragEnd: clear,
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (!event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const down = event.key === 'ArrowDown';
      const neighbor = ids[ids.indexOf(id) + (down ? 1 : -1)];
      if (neighbor) {
        capture(scope);
        onReorder(scope, moveItem(ids, id, neighbor, down));
        announce(`${label} moved ${down ? 'down' : 'up'}.`);
      }
    },
  });
  const containerProps = (scope: string | undefined, id: string, ids: string[]) => ({
    ref(node: HTMLElement | null) {
      const key = keyFor(scope, id);
      if (node) nodes.current.set(key, node); else nodes.current.delete(key);
    },
    'data-sidebar-dragging': preview?.scope === scope && preview?.id === id ? true : undefined,
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!drag.current || drag.current.scope !== scope) return;
      event.preventDefault(); event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      if (drag.current.id === id) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      const after = event.clientY > bounds.top + bounds.height / 2;
      const movingDown = ids.indexOf(drag.current.id) < ids.indexOf(id);
      if (after !== movingDown) return;
      const next = moveItem(ids, drag.current.id, id, after);
      if (next.every((value, index) => value === ids[index])) return;
      capture(scope);
      drag.current = { ...drag.current, preview: next };
      setPreview(drag.current);
    },
    onDrop(event: DragEvent<HTMLElement>) {
      if (!drag.current || drag.current.scope !== scope) return;
      event.preventDefault(); event.stopPropagation();
      onReorder(scope, orderedIds(ids, drag.current.preview ?? ids));
      announce('Sidebar order updated.'); clear();
    },
  });
  return { props, containerProps, order, announcement };
}
