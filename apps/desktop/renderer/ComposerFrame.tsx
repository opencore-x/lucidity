import type { ComponentProps, ReactNode } from 'react';

/** Shared Code/Chat composer surface; each mode supplies its editor and actions. */
export function ComposerFrame({ children, className = '', surfaceClassName = '', footnote, announceFootnote = false, ...props }:
  ComponentProps<'div'> & { surfaceClassName?: string; footnote?: ReactNode; announceFootnote?: boolean }) {
  return <div {...props} className={`composer ${className}`}>
    <div className={`composer-input ${surfaceClassName}`}>{children}</div>
    <div className="composer-footnote" role={announceFootnote ? 'status' : undefined}>{footnote}</div>
  </div>;
}
