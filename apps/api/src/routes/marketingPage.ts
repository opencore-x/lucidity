import { readFileSync } from 'node:fs';
import {
  changelogDesktopDownloads,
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
const deviceArt = asset('device-art.html');
const previewForm = asset('preview-form.html');
const earlyTemplate = asset('early-access.html');
const earlyStyles = asset('early-access.css');
const changelog = asset('changelog.html');
const changelogStyles = asset('changelog.css');

export function changelogPage(nonce: string): string {
  const macEnabled = process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED === '1';
  return changelog
    .replace('{{assets}}', `<style nonce="${nonce}">${styles}\n${changelogStyles}</style>`)
    .replace('{{desktopInstallers}}', changelogDesktopDownloads(macEnabled));
}

export function earlyAccessPage(nonce: string): string {
  return earlyTemplate
    .replace('{{assets}}', `<style nonce="${nonce}">${styles}\n${earlyStyles}</style><script nonce="${nonce}">${script}</script>`)
    .replace('{{deviceArt}}', deviceArt)
    .replace('{{previewForm}}', previewForm);
}

export function marketingPage(nonce: string): string {
  const macEnabled = process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED === '1';
  return template
    .replace('{{deviceArt}}', deviceArt)
    .replace('{{previewForm}}', previewForm)
    .replace(
      '{{assets}}',
      `<style nonce="${nonce}">${styles}</style>${desktopDownloadAssets(nonce)}<script nonce="${nonce}">${script}</script>`,
    )
    .replaceAll('{{downloads}}', desktopDownloadControls(macEnabled))
    .replace('{{dialog}}', macEnabled ? macDownloadDialog() : '');
}
