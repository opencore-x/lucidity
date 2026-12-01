const releases = 'https://github.com/opencore-x/lucidity-releases/releases/download';
const appleIcon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M17.05 12.54c.03 3.03 2.66 4.04 2.69 4.05-.02.07-.42 1.44-1.38 2.86-.83 1.23-1.7 2.45-3.06 2.48-1.34.02-1.77-.79-3.3-.79s-2.01.76-3.28.82c-1.31.05-2.3-1.33-3.14-2.55-1.71-2.5-3.02-7.06-1.26-10.14.88-1.53 2.44-2.5 4.14-2.53 1.29-.02 2.51.87 3.3.87.79 0 2.27-1.07 3.83-.91.65.03 2.48.27 3.66 2-.1.06-2.23 1.3-2.2 3.84ZM14.57 5.05c.7-.85 1.17-2.03 1.04-3.2-1.01.04-2.23.67-2.95 1.52-.65.76-1.22 1.98-1.07 3.13 1.12.09 2.27-.58 2.98-1.45Z"/></svg>';
const windowsIcon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z"/></svg>';

export function desktopDownloads({ hidden = false, prominent = false } = {}): string {
  const linkClass = prominent ? 'primary download-button' : 'secondary';
  const apple = prominent ? appleIcon : '';
  const windows = prominent ? windowsIcon : '';
  const mac = process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED === '1'
    ? `<a class="${linkClass}" href="${releases}/desktop-v0.3.0/Lucidity-Code-0.3.0-darwin-arm64.dmg">${apple}Mac (Apple Silicon)</a>
<a class="${linkClass}" href="${releases}/desktop-v0.3.0/Lucidity-Code-0.3.0-darwin-x64.dmg">${apple}Mac (Intel)</a>`
    : '';
  return `<section id="desktop-downloads" aria-labelledby="desktop-download-title"${hidden ? ' hidden' : ''}>
<h2 id="desktop-download-title">Download Lucidity</h2>
<div class="actions">
${mac}
<a class="${linkClass}" href="${releases}/windows-tester/Lucidity-Build-0.3.0-windows-x64.exe" aria-describedby="windows-preview-note">${windows}Windows x64 preview</a>
</div>
<p id="windows-preview-note" class="fine">The Windows preview is unsigned. Windows may show a SmartScreen warning.</p>
</section>`;
}
