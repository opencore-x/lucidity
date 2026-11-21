import type { BrowserWindow, NativeTheme } from 'electron';
import { release } from 'node:os';

export function applyWindowAppearance(
  window: Pick<BrowserWindow, 'setVibrancy' | 'setBackgroundMaterial' | 'setBackgroundColor'>,
  preferences: Pick<NativeTheme, 'prefersReducedTransparency' | 'shouldUseHighContrastColors'>,
  platform: NodeJS.Platform = process.platform,
  osRelease: string = release(),
) {
  const [major, , build] = osRelease.split('.').map(Number);
  // Electron's system backdrop requires Windows 11 22H2 (build 22621).
  const supportsAcrylic = platform === 'win32' && (major > 10 || (major === 10 && build >= 22621));
  const glass = (platform === 'darwin' || supportsAcrylic) && !preferences.prefersReducedTransparency && !preferences.shouldUseHighContrastColors;
  if (platform === 'darwin') window.setVibrancy(glass ? 'sidebar' : null);
  if (supportsAcrylic) window.setBackgroundMaterial(glass ? 'acrylic' : 'none');
  window.setBackgroundColor(glass ? '#00000000' : '#202020');
}
