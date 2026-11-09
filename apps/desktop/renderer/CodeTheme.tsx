import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { codeThemeKey, readCodeTheme, type CodeTheme } from './codeThemes';
import { monaco } from './monaco';

const ThemeContext = createContext<{
  theme: CodeTheme;
  setTheme: (theme: CodeTheme) => void;
}>({
  theme: 'lucidity',
  setTheme: () => {},
});

export function CodeThemeProvider({ children }: { children: ReactNode }) {
  const [theme, updateTheme] = useState(readCodeTheme);
  useLayoutEffect(() => {
    monaco.editor.setTheme(theme);
  }, [theme]);
  const value = useMemo(
    () => ({
      theme,
      setTheme: (next: CodeTheme) => {
        updateTheme(next);
        try {
          localStorage.setItem(codeThemeKey, next);
        } catch {
          /* Keep the session preference if storage is unavailable. */
        }
      },
    }),
    [theme],
  );
  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export const useCodeTheme = () => useContext(ThemeContext);
