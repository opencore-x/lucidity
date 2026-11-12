import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { AuroraVariant } from './workspaceStatus';

type Preferences = Record<AuroraVariant, boolean>;
const defaults: Preferences = { work: false, create: true, archive: true };
const storageKey = 'lucidity.code-auroras.v1';
const AuroraContext = createContext({ preferences: defaults, setEnabled: (_variant: AuroraVariant, _enabled: boolean) => {} });

function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
    return Object.fromEntries(Object.entries(defaults).map(([key, value]) =>
      [key, typeof saved?.[key] === 'boolean' ? saved[key] : value])) as Preferences;
  } catch { return defaults; }
}

export function AuroraPreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, update] = useState(readPreferences);
  const value = useMemo(() => ({ preferences, setEnabled: (variant: AuroraVariant, enabled: boolean) => {
    const next = { ...preferences, [variant]: enabled };
    update(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep the session choice. */ }
  } }), [preferences]);
  return <AuroraContext.Provider value={value}>{children}</AuroraContext.Provider>;
}

export const useAuroraPreferences = () => useContext(AuroraContext);
