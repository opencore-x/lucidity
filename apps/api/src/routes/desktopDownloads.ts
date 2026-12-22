import { readFileSync } from 'node:fs';

const releases = 'https://github.com/opencore-x/lucidity-releases/releases/download';
const appleIcon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M17.05 12.54c.03 3.03 2.66 4.04 2.69 4.05-.02.07-.42 1.44-1.38 2.86-.83 1.23-1.7 2.45-3.06 2.48-1.34.02-1.77-.79-3.3-.79s-2.01.76-3.28.82c-1.31.05-2.3-1.33-3.14-2.55-1.71-2.5-3.02-7.06-1.26-10.14.88-1.53 2.44-2.5 4.14-2.53 1.29-.02 2.51.87 3.3.87.79 0 2.27-1.07 3.83-.91.65.03 2.48.27 3.66 2-.1.06-2.23 1.3-2.2 3.84ZM14.57 5.05c.7-.85 1.17-2.03 1.04-3.2-1.01.04-2.23.67-2.95 1.52-.65.76-1.22 1.98-1.07 3.13 1.12.09 2.27-.58 2.98-1.45Z"/></svg>';
const windowsIcon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z"/></svg>';

const fallbackVersion = '0.5.1';
const fallbackInstallers = {
  macSilicon: `${releases}/desktop-v${fallbackVersion}/Lucidity-Code-${fallbackVersion}-darwin-arm64.dmg`,
  macIntel: `${releases}/desktop-v${fallbackVersion}/Lucidity-Code-${fallbackVersion}-darwin-x64.dmg`,
  macVersion: fallbackVersion,
  windows: `${releases}/windows-tester/Lucidity-Build-${fallbackVersion}-windows-x64.exe`,
  windowsVersion: fallbackVersion,
};

type Installers = typeof fallbackInstallers;
// The shipped links are the fallback until the release feeds answer, and whenever they fail.
let installers = { ...fallbackInstallers };
const macDmg = new RegExp(`^${releases.replaceAll('.', '\\.')}/desktop-v(\\d+\\.\\d+\\.\\d+)/Lucidity-Code-\\1-darwin-(arm64|x64)\\.dmg$`);
const windowsExe = /^path: (Lucidity-Build-(\d+\.\d+\.\d+)-windows-x64\.exe)$/m;

async function feed(fetchImpl: typeof fetch, url: string): Promise<string> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
}

// Mac follows the release GitHub marks Latest, Windows the tester update feed, so the
// website offers the same installers the apps update to.
export async function refreshLatestInstallers(fetchImpl: typeof fetch = fetch): Promise<Installers> {
  const [mac, windows] = await Promise.allSettled([
    feed(fetchImpl, `${releases.replace(/\/download$/, '')}/latest/download/downloads.json`).then(text => {
      const downloads = (JSON.parse(text) as { downloads?: { platform?: string; arch?: string; url?: string }[] }).downloads ?? [];
      const url = (arch: string) => downloads.find(d => d.platform === 'macos' && d.arch === arch)?.url ?? '';
      const [silicon, intel] = [url('arm64'), url('x64')];
      const [a, b] = [macDmg.exec(silicon), macDmg.exec(intel)];
      if (!a?.[1] || !b || a[2] !== 'arm64' || b[2] !== 'x64' || a[1] !== b[1]) throw new Error('downloads.json has no matching Mac installers');
      return { macSilicon: silicon, macIntel: intel, macVersion: a[1] };
    }),
    feed(fetchImpl, `${releases}/windows-tester/tester-win32-x64.yml`).then(text => {
      const [, file, version] = windowsExe.exec(text) ?? [];
      if (!file || !version) throw new Error('tester-win32-x64.yml names no Windows installer');
      return { windows: `${releases}/windows-tester/${file}`, windowsVersion: version };
    }),
  ]);
  for (const result of [mac, windows]) {
    if (result.status === 'fulfilled') installers = { ...installers, ...result.value };
    else console.warn('[downloads] keeping current installer links:', (result.reason as Error).message);
  }
  return installers;
}

export function keepInstallersLatest(intervalMs = 5 * 60_000): () => void {
  const refresh = () => void refreshLatestInstallers().catch(() => undefined);
  refresh();
  const timer = setInterval(refresh, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

export function resetInstallersForTest(): void {
  installers = { ...fallbackInstallers };
}

export function changelogDesktopDownloads(macEnabled: boolean): string {
  const { macSilicon, macIntel, macVersion, windows, windowsVersion } = installers;
  return `${macEnabled ? `<div class="release-installer">
    <p><strong>Mac</strong> <span>${macVersion}</span></p>
    <div class="release-installer-links">
      <a href="${macSilicon}">Mac (Apple silicon)</a>
      <a href="${macIntel}">Mac (Intel)</a>
    </div>
  </div>` : ''}
  <div class="release-installer">
    <p><strong>Windows tester</strong> <span>${windowsVersion}</span></p>
    <a href="${windows}" aria-describedby="changelog-windows-warning">Windows x64</a>
    <p id="changelog-windows-warning">Unsigned preview. Windows may show a SmartScreen warning.</p>
  </div>`;
}
const downloadIcon = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>';
const styles = readFileSync(new URL('../../assets/desktop-downloads.css', import.meta.url), 'utf8');
const script = readFileSync(new URL('../../assets/desktop-downloads.js', import.meta.url), 'utf8');

export function desktopDownloadAssets(nonce: string): string {
  return `<style nonce="${nonce}">${styles}</style><script nonce="${nonce}">${script}</script>`;
}

export function desktopDownloadControls(macEnabled = true): string {
  const { macSilicon, macIntel, windows } = installers;
  return `<div class="download-actions">
${macEnabled ? `<button class="download-platform mac" type="button" data-mac-download aria-haspopup="dialog" aria-controls="mac-download-dialog" hidden>${appleIcon}Download for Mac</button>
<div class="mac-download-fallback"><a href="${macSilicon}">Mac Apple Silicon</a><a href="${macIntel}">Mac Intel</a></div>` : ''}
<a class="download-platform windows" href="${windows}" aria-describedby="windows-preview-note">${windowsIcon}Download for Windows</a>
</div>`;
}

export function macDownloadDialog(): string {
  const { macSilicon, macIntel } = installers;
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
