import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

export type InterfaceFont = 'geist' | 'dm-sans';
const storageKey = 'lucidity.interface-font.v1';
const FontContext = createContext({ font: 'geist' as InterfaceFont, setFont: (_font: InterfaceFont) => {} });

export function InterfaceFontProvider({ children }: { children: ReactNode }) {
  const [font, updateFont] = useState<InterfaceFont>(() => {
    try { return localStorage.getItem(storageKey) === 'dm-sans' ? 'dm-sans' : 'geist'; }
    catch { return 'geist'; }
  });
  const value = useMemo(() => ({ font, setFont: (next: InterfaceFont) => {
    updateFont(next);
    try { localStorage.setItem(storageKey, next); } catch { /* Keep the session choice. */ }
  } }), [font]);
  return <FontContext.Provider value={value}>
    <div className="desktop-appearance" data-interface-font={font}>{children}</div>
  </FontContext.Provider>;
}

export const useInterfaceFont = () => useContext(FontContext);
