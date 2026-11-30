const releases = 'https://github.com/opencore-x/lucidity-releases/releases/download';

export function desktopDownloads(hidden = false): string {
  const mac = process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED === '1'
    ? `<a class="secondary" href="${releases}/desktop-v0.3.0/Lucidity-Code-0.3.0-darwin-arm64.dmg">Mac (Apple Silicon)</a>
<a class="secondary" href="${releases}/desktop-v0.3.0/Lucidity-Code-0.3.0-darwin-x64.dmg">Mac (Intel)</a>`
    : '';
  return `<section id="desktop-downloads" aria-labelledby="desktop-download-title"${hidden ? ' hidden' : ''}>
<h2 id="desktop-download-title">Download Lucidity Build</h2>
<div class="actions">
${mac}
<a class="secondary" href="${releases}/windows-tester/Lucidity-Build-Tester-0.3.0-win32-x64.exe" aria-describedby="windows-preview-note">Windows x64 preview</a>
</div>
<p id="windows-preview-note" class="fine">The Windows preview is unsigned. Windows may show a SmartScreen warning.</p>
</section>`;
}
