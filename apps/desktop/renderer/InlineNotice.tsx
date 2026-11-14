import type { ReactNode } from 'react';
import { CircleAlert, Clock3, X } from 'lucide-react';

/** Recoverable problems and pending delivery share one quiet, readable surface. */
export function InlineNotice({ text, pending = false, actions, className = '', onDismiss, dismissLabel = 'Dismiss message' }: {
  text: string; pending?: boolean; actions?: ReactNode; className?: string; onDismiss?: () => void; dismissLabel?: string;
}) {
  const Icon = pending ? Clock3 : CircleAlert;
  return <div className={`inline-notice ${pending ? 'inline-notice-pending' : ''} ${className}`} role="status">
    <Icon size={16} aria-hidden="true" />
    <div className="inline-notice-content">
      <div className="inline-notice-text">{text}</div>
      {actions && <div className="inline-notice-actions">{actions}</div>}
    </div>
    {onDismiss && <button className="icon-button notice-dismiss" aria-label={dismissLabel} title={dismissLabel} onClick={onDismiss}><X size={14} aria-hidden="true" /></button>}
  </div>;
}
