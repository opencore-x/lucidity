import type { ReactNode } from 'react';

export function SettingRow({ label, description, htmlFor, children }: {
  label: string; description?: ReactNode; htmlFor?: string; children: ReactNode;
}) {
  return <div className="setting-row">
    <div className="setting-copy">
      {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span className="setting-label">{label}</span>}
      {description && <p>{description}</p>}
    </div>
    <div className="setting-control">{children}</div>
  </div>;
}
