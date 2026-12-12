import { readFileSync } from 'node:fs';

const releases = 'https://github.com/opencore-x/lucidity-releases/releases/download';
const appleIcon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M17.05 12.54c.03 3.03 2.66 4.04 2.69 4.05-.02.07-.42 1.44-1.38 2.86-.83 1.23-1.7 2.45-3.06 2.48-1.34.02-1.77-.79-3.3-.79s-2.01.76-3.28.82c-1.31.05-2.3-1.33-3.14-2.55-1.71-2.5-3.02-7.06-1.26-10.14.88-1.53 2.44-2.5 4.14-2.53 1.29-.02 2.51.87 3.3.87.79 0 2.27-1.07 3.83-.91.65.03 2.48.27 3.66 2-.1.06-2.23 1.3-2.2 3.84ZM14.57 5.05c.7-.85 1.17-2.03 1.04-3.2-1.01.04-2.23.67-2.95 1.52-.65.76-1.22 1.98-1.07 3.13 1.12.09 2.27-.58 2.98-1.45Z"/></svg>';
const windowsIcon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z"/></svg>';

const macSilicon = `${releases}/desktop-v0.5.1/Lucidity-Code-0.5.1-darwin-arm64.dmg`;
const macIntel = `${releases}/desktop-v0.5.1/Lucidity-Code-0.5.1-darwin-x64.dmg`;
const windowsDownload = `${releases}/windows-tester/Lucidity-Build-0.5.1-windows-x64.exe`;
const downloadIcon = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>';
const styles = readFileSync(new URL('../../assets/desktop-downloads.css', import.meta.url), 'utf8');
const script = readFileSync(new URL('../../assets/desktop-downloads.js', import.meta.url), 'utf8');

export function desktopDownloadAssets(nonce: string): string {
  return `<style nonce="${nonce}">${styles}</style><script nonce="${nonce}">${script}</script>`;
}

export function desktopDownloadControls(macEnabled = true): string {
  return `<div class="download-actions">
${macEnabled ? `<button class="download-platform mac" type="button" data-mac-download aria-haspopup="dialog" aria-controls="mac-download-dialog" hidden>${appleIcon}Download for Mac</button>
<div class="mac-download-fallback"><a href="${macSilicon}">Mac Apple Silicon</a><a href="${macIntel}">Mac Intel</a></div>` : ''}
<a class="download-platform windows" href="${windowsDownload}" aria-describedby="windows-preview-note">${windowsIcon}Download for Windows</a>
</div>`;
}

export function macDownloadDialog(): string {
  return `<dialog id="mac-download-dialog" aria-labelledby="mac-download-title" aria-describedby="mac-download-description">
<div class="download-dialog-top">${appleIcon}<form method="dialog"><button class="download-close" type="submit" aria-label="Close Mac downloads" autofocus><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m6 6 12 12M18 6 6 18"/></svg></button></form></div>
<h2 id="mac-download-title">Lucidity for your Mac.</h2>
<p id="mac-download-description">Choose the download that matches your Mac.</p>
<div class="mac-options">
<a href="${macSilicon}"><span><strong>Apple Silicon</strong><small>For Macs with an Apple M-series chip</small></span>${downloadIcon}</a>
<a href="${macIntel}"><span><strong>Intel</strong><small>For Macs with an Intel processor</small></span>${downloadIcon}</a>
</div>
<p class="chip-help">Not sure? Open the Apple menu → <strong>About This Mac</strong>. Look for <strong>Chip</strong> or <strong>Processor</strong>.</p>
</dialog>`;
}

export function desktopDownloads({ hidden = false } = {}): string {
  const macEnabled = process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED === '1';
  return `<section id="desktop-downloads" aria-labelledby="desktop-download-title"${hidden ? ' hidden' : ''}>
<h2 id="desktop-download-title">Download Lucidity</h2>
${desktopDownloadControls(macEnabled)}
<p id="windows-preview-note" class="fine">The Windows preview is unsigned. Windows may show a SmartScreen warning.</p>
${macEnabled ? macDownloadDialog() : ''}
</section>`;
}
