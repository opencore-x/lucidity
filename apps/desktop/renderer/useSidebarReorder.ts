import { useRef, useState, type DragEvent, type KeyboardEvent } from 'react';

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
  const drag = useRef<{ scope?: string; id: string } | undefined>(undefined);
  const [target, setTarget] = useState<{ scope?: string; id: string; after: boolean }>();
  const [announcement, announce] = useState('');
  const clear = () => { drag.current = undefined; setTarget(undefined); };
  const props = (scope: string | undefined, id: string, ids: string[], label: string) => ({
    draggable: true,
    'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    'data-reorder': target?.scope === scope && target?.id === id ? target.after ? 'after' : 'before' : undefined,
    onDragStart(event: DragEvent<HTMLElement>) {
      drag.current = { scope, id };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-lucidity-sidebar', id);
      event.stopPropagation();
    },
    onDragEnd: clear,
    onDragLeave(event: DragEvent<HTMLElement>) {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(undefined);
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!drag.current || drag.current.scope !== scope || drag.current.id === id) return;
      event.preventDefault(); event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      const bounds = event.currentTarget.getBoundingClientRect();
      setTarget({ scope, id, after: event.clientY > bounds.top + bounds.height / 2 });
    },
    onDrop(event: DragEvent<HTMLElement>) {
      if (!drag.current || drag.current.scope !== scope) return;
      event.preventDefault(); event.stopPropagation();
      const bounds = event.currentTarget.getBoundingClientRect();
      onReorder(scope, moveItem(ids, drag.current.id, id, event.clientY > bounds.top + bounds.height / 2));
      announce('Sidebar order updated.'); clear();
    },
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (!event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const down = event.key === 'ArrowDown';
      const neighbor = ids[ids.indexOf(id) + (down ? 1 : -1)];
      if (neighbor) {
        onReorder(scope, moveItem(ids, id, neighbor, down));
        announce(`${label} moved ${down ? 'down' : 'up'}.`);
      }
    },
  });
  return { props, announcement };
}
