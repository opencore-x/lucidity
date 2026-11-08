import type { BrowserWindow, NativeTheme } from 'electron';

export function applyWindowAppearance(
  window: Pick<BrowserWindow, 'setVibrancy' | 'setBackgroundColor'>,
  preferences: Pick<NativeTheme, 'prefersReducedTransparency' | 'shouldUseHighContrastColors'>,
  platform: NodeJS.Platform = process.platform,
) {
  const glass = platform === 'darwin' && !preferences.prefersReducedTransparency && !preferences.shouldUseHighContrastColors;
  if (platform === 'darwin') window.setVibrancy(glass ? 'sidebar' : null);
  window.setBackgroundColor(glass ? '#00000000' : '#202020');
}
