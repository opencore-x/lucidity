import { readFileSync } from 'node:fs';
import {
  desktopDownloadAssets,
  desktopDownloadControls,
  macDownloadDialog,
} from './desktopDownloads.js';

const asset = (file: string) =>
  readFileSync(
    new URL(`../../assets/website/${file}`, import.meta.url),
    'utf8',
  );
const template = asset('index.html');
const styles = asset('styles.css');
const script = asset('preview.js');

export function marketingPage(nonce: string): string {
  const macEnabled = process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED === '1';
  return template
    .replace(
      '{{assets}}',
      `<style nonce="${nonce}">${styles}</style>${desktopDownloadAssets(nonce)}<script nonce="${nonce}">${script}</script>`,
    )
    .replaceAll('{{downloads}}', desktopDownloadControls(macEnabled))
    .replace('{{dialog}}', macEnabled ? macDownloadDialog() : '');
}
