import React from 'react';
import { createRoot } from 'react-dom/client';
import { SignInGate } from './SignInGate';
import { CodeThemeProvider } from './CodeTheme';
import { InterfaceFontProvider } from './InterfaceFont';
import { AuroraPreferencesProvider } from './AuroraPreferences';
import { WorktreeActivityProvider } from './WorktreeActivityPreferences';
import './styles.css';
import { api } from './api';
import { SoftwareUpdates } from './SoftwareUpdates';
import { WindowsTitlebar } from './WindowsTitlebar';
if (api.platform === 'win32') document.documentElement.dataset.windowsChrome = '';
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: string }
> {
  state = { error: '' };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    return this.state.error ? (
      <div className="fatal-error">
        <h1>Lucidity Build needs to reopen.</h1>
        <p>Your saved files and recovered drafts are retained.</p>
        <pre>{this.state.error}</pre>
        <button onClick={() => location.reload()}>Reopen Lucidity Build</button>
      </div>
    ) : (
      this.props.children
    );
  }
}
// Load local fonts before Monaco and the terminal measure character widths.
void Promise.allSettled([
  document.fonts.load('14px "Geist"'),
  document.fonts.load('14px "Geist Mono"'),
]).then(() => {
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary>
      <InterfaceFontProvider><CodeThemeProvider><AuroraPreferencesProvider><WorktreeActivityProvider><SoftwareUpdates><WindowsTitlebar /><SignInGate /></SoftwareUpdates></WorktreeActivityProvider></AuroraPreferencesProvider></CodeThemeProvider></InterfaceFontProvider>
    </ErrorBoundary>,
  );
});
