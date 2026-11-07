import type { CSSProperties } from 'react';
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
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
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
        event.preventDefault();
        const target = event.currentTarget;
        target.setPointerCapture(event.pointerId);
        const origin =
          direction === 'horizontal' ? event.clientX : event.clientY;
        const move = (next: PointerEvent) => {
          const point =
            direction === 'horizontal' ? next.clientX : next.clientY;
          onChange(clamp(value + (point - origin) * (reverse ? -1 : 1)));
        };
        const done = () => {
          target.removeEventListener('pointermove', move);
          target.removeEventListener('pointerup', done);
          target.removeEventListener('pointercancel', done);
        };
        target.addEventListener('pointermove', move);
        target.addEventListener('pointerup', done);
        target.addEventListener('pointercancel', done);
      }}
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
