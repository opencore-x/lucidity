import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desktopDownloadControls, macDownloadDialog, refreshLatestInstallers, resetInstallersForTest } from './desktopDownloads.js';

const base = 'https://github.com/opencore-x/lucidity/releases';
const historical = 'https://github.com/opencore-x/lucidity-releases/releases/download';
const mac = (version: string, arch: string) => `${base}/download/desktop-v${version}/Lucidity-Code-${version}-darwin-${arch}.dmg`;
const feeds = (answers: Record<string, string | number>): typeof fetch => (async (input: string | URL | Request) => {
  const answer = answers[String(input)];
  if (answer === undefined) throw new Error(`unexpected ${String(input)}`);
  return typeof answer === 'number' ? new Response('', { status: answer }) : new Response(answer);
}) as typeof fetch;
const macFeed = `${base}/latest/download/downloads.json`;
const windowsFeed = `${base}/download/windows-tester/tester-win32-x64.yml`;
const downloadsJson = (version: string) => JSON.stringify({
  tag: `desktop-v${version}`,
  version,
  downloads: [
    { platform: 'macos', arch: 'arm64', url: mac(version, 'arm64') },
    { platform: 'macos', arch: 'x64', url: mac(version, 'x64') },
  ],
});

test('download links follow the latest published installers', async (t) => {
  t.after(resetInstallersForTest);
  await refreshLatestInstallers(feeds({
    [macFeed]: downloadsJson('0.8.0'),
    [windowsFeed]: 'version: 0.8.0\nfiles:\n  - url: Lucidity-Build-0.8.0-windows-x64.exe\npath: Lucidity-Build-0.8.0-windows-x64.exe\n',
  }));
  const html = desktopDownloadControls(true) + macDownloadDialog();
  for (const arch of ['arm64', 'x64']) assert.ok(html.includes(mac('0.8.0', arch)));
  assert.ok(html.includes(`${base}/download/windows-tester/Lucidity-Build-0.8.0-windows-x64.exe`));
  assert.doesNotMatch(html, /lucidity-releases/);
});

test('a failing or unexpected feed keeps the links it had', async (t) => {
  t.after(resetInstallersForTest);
  const before = desktopDownloadControls(true);
  for (const arch of ['arm64', 'x64'])
    assert.ok(before.includes(`${historical}/desktop-v0.7.0/Lucidity-Code-0.7.0-darwin-${arch}.dmg`));
  await refreshLatestInstallers(feeds({ [macFeed]: 503, [windowsFeed]: 'path: evil.exe\n' }));
  assert.equal(desktopDownloadControls(true), before);
  await refreshLatestInstallers(feeds({
    [macFeed]: downloadsJson('0.8.0').replace('desktop-v0.8.0', 'npm-v0.8.0'),
    [windowsFeed]: 404,
  }));
  assert.equal(desktopDownloadControls(true), before);
  await refreshLatestInstallers(feeds({
    [macFeed]: downloadsJson('0.8.0'),
    [windowsFeed]: 'version: 0.8.0\npath: Lucidity-Build-0.7.0-windows-x64.exe\n',
  }));
  const after = desktopDownloadControls(true);
  assert.ok(after.includes(mac('0.8.0', 'arm64')));
  assert.ok(after.includes(`${historical}/windows-tester/Lucidity-Build-0.7.0-windows-x64.exe`));
  await refreshLatestInstallers(feeds({ [macFeed]: 404, [windowsFeed]: 503 }));
  assert.equal(desktopDownloadControls(true), after);
});
