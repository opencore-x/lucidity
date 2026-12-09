import { Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';

export const SUPPORT_EMAIL = 'dev@opencore.in';
const SITE = 'https://lucidity.build';

// The in-app browser can fail to present (no browser on an emulator, or a sheet
// already up), so fall back to handing the URL to the system.
async function openPage(path: string) {
  const url = `${SITE}${path}`;
  try {
    await WebBrowser.openBrowserAsync(url);
  } catch {
    await Linking.openURL(url).catch(() => {});
  }
}

export const openPrivacyPolicy = () => openPage('/privacy');
export const openTerms = () => openPage('/terms');
export const openSupport = () =>
  Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=Lucidity%20support`).catch(() => openPage('/about'));
