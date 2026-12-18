import { useId, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';

type Props = ComponentProps<'button'> & { 'aria-label': string; hint?: string };

export function ComposerToolButton({ hint, ...props }: Props) {
  const id = useId();
  const [anchor, setAnchor] = useState<DOMRect>();
  const show = (button: HTMLButtonElement) => {
    if (!props['aria-expanded'] && !props['aria-busy']) setAnchor(button.getBoundingClientRect());
  };
  const hide = () => setAnchor(undefined);
  const visible = !!anchor && !props['aria-expanded'] && !props['aria-busy'];
  const below = anchor && anchor.top < 88;
  const margin = Math.min(132, window.innerWidth / 2);
  return <>
    <button {...props} type="button" aria-describedby={visible ? id : undefined}
      onMouseEnter={event => show(event.currentTarget)} onMouseLeave={hide}
      onFocus={event => show(event.currentTarget)} onBlur={hide}
      onKeyDown={event => { if (visible && event.key === 'Escape') { event.stopPropagation(); hide(); } }}
      onClick={event => { hide(); props.onClick?.(event); }} />
    {visible && createPortal(
      <div id={id} role="tooltip" className="queue-control-tooltip" data-below={below || undefined}
        style={{ left: Math.max(margin, Math.min(window.innerWidth - margin, anchor.left + anchor.width / 2)),
          translate: '-50% 0', top: below ? anchor.bottom + 8 : anchor.top - 8 }}>
        {hint ?? props['aria-label']}
      </div>, document.body)}
  </>;
}
