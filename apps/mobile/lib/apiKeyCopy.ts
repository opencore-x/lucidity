import { Platform } from 'react-native';

/**
 * What an API key is for, in one place because two screens say it and they were saying it
 * differently the moment one of them changed.
 *
 * Platform-split for a reason rather than for tidiness: the iOS sentence ends "from your iPhone
 * Lock Screen via iOS Shortcuts", which on an Android phone describes a device the reader does
 * not have and a feature they cannot reach. The key itself is account-wide and works from
 * anywhere, so what changes is the example, not the capability.
 */
export const API_KEY_FOOTER =
  Platform.OS === 'android'
    ? 'Connect AI assistants (Claude Desktop, Cursor) to your tasks. The key works from anywhere you can send an HTTP request.'
    : 'Connect AI assistants (Claude Desktop, Cursor) and enable ultra-fast task capture from your iPhone Lock Screen via iOS Shortcuts.';
