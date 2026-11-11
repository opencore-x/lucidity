import { useRef, type PointerEvent } from 'react';
export function ResizeHandle({
  direction,
  label,
  value,
  min,
  max,
  onChange,
  reverse = false,
}: {
  direction: 'horizontal' | 'vertical';
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  reverse?: boolean;
}) {
  const drag = useRef<{ pointerId: number; origin: number; value: number } | undefined>(undefined);
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={direction === 'horizontal' ? 'vertical' : 'horizontal'}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      className={`resize-handle ${direction}`}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          origin: direction === 'horizontal' ? event.clientX : event.clientY,
          value,
        };
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || active.pointerId !== event.pointerId) return;
        if (!(event.buttons & 1)) { finish(event); return; }
        const point = direction === 'horizontal' ? event.clientX : event.clientY;
        onChange(clamp(active.value + (point - active.origin) * (reverse ? -1 : 1)));
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onKeyDown={(event) => {
        if (
          !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
            event.key,
          )
        )
          return;
        event.preventDefault();
        const delta =
          event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 15 : -15;
        onChange(clamp(value + delta * (reverse ? -1 : 1)));
      }}
    />
  );
}
