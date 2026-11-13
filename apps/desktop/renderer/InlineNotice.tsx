import type { ReactNode } from 'react';
import { CircleAlert, Clock3 } from 'lucide-react';

/** Recoverable problems and pending delivery share one quiet, readable surface. */
export function InlineNotice({ text, pending = false, actions, className = '' }: {
  text: string; pending?: boolean; actions?: ReactNode; className?: string;
}) {
  const Icon = pending ? Clock3 : CircleAlert;
  return <div className={`inline-notice ${pending ? 'inline-notice-pending' : ''} ${className}`} role="status">
    <Icon size={16} aria-hidden="true" />
    <div className="inline-notice-content">
      <div className="inline-notice-text">{text}</div>
      {actions && <div className="inline-notice-actions">{actions}</div>}
    </div>
  </div>;
}
