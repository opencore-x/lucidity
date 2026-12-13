import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desktopDownloadControls, macDownloadDialog, refreshLatestInstallers, resetInstallersForTest } from './desktopDownloads.js';

const base = 'https://github.com/opencore-x/lucidity-releases/releases';
const mac = (version: string, arch: string) => `${base}/download/desktop-v${version}/Lucidity-Code-${version}-darwin-${arch}.dmg`;
const feeds = (answers: Record<string, string | number>): typeof fetch => (async (input: string | URL | Request) => {
  const answer = answers[String(input)];
  if (answer === undefined) throw new Error(`unexpected ${String(input)}`);
  return typeof answer === 'number' ? new Response('', { status: answer }) : new Response(answer);
}) as typeof fetch;
const macFeed = `${base}/latest/download/downloads.json`;
const windowsFeed = `${base}/download/windows-tester/tester-win32-x64.yml`;
const downloadsJson = (version: string) => JSON.stringify({
  version,
  downloads: [
    { platform: 'macos', arch: 'arm64', url: mac(version, 'arm64') },
    { platform: 'macos', arch: 'x64', url: mac(version, 'x64') },
  ],
});

test('download links follow the latest published installers', async (t) => {
  t.after(resetInstallersForTest);
  await refreshLatestInstallers(feeds({
    [macFeed]: downloadsJson('0.6.0'),
    [windowsFeed]: 'version: 0.6.0\nfiles:\n  - url: Lucidity-Build-0.6.0-windows-x64.exe\npath: Lucidity-Build-0.6.0-windows-x64.exe\n',
  }));
  const html = desktopDownloadControls(true) + macDownloadDialog();
  for (const arch of ['arm64', 'x64']) assert.ok(html.includes(mac('0.6.0', arch)));
  assert.ok(html.includes(`${base}/download/windows-tester/Lucidity-Build-0.6.0-windows-x64.exe`));
  assert.doesNotMatch(html, /0\.5\.1/);
});

test('a failing or unexpected feed keeps the links it had', async (t) => {
  t.after(resetInstallersForTest);
  const before = desktopDownloadControls(true);
  await refreshLatestInstallers(feeds({ [macFeed]: 503, [windowsFeed]: 'path: evil.exe\n' }));
  assert.equal(desktopDownloadControls(true), before);
  await refreshLatestInstallers(feeds({
    [macFeed]: JSON.stringify({ downloads: [{ platform: 'macos', arch: 'arm64', url: 'https://example.com/x.dmg' }] }),
    [windowsFeed]: 404,
  }));
  assert.equal(desktopDownloadControls(true), before);
  await refreshLatestInstallers(feeds({ [macFeed]: downloadsJson('0.6.0'), [windowsFeed]: 404 }));
  const after = desktopDownloadControls(true);
  assert.ok(after.includes(mac('0.6.0', 'arm64')));
  assert.ok(after.includes('Lucidity-Build-0.5.1-windows-x64.exe'));
});
