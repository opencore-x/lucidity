import path from 'node:path';

export const RELEASE_DOWNLOADS = 'https://github.com/opencore-x/lucidity-releases/releases/latest/download/';

export function installerConfig({ desktop, application, output, electronVersion, platform, arch, unsignedTest = false, publisher, feed = RELEASE_DOWNLOADS }) {
  if (!['darwin', 'win32'].includes(platform) || !['arm64', 'x64'].includes(arch)) throw Error('Unsupported installer target');
  const url = new URL(feed);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw Error('The update feed must be HTTPS without credentials, query or fragment');
  if (!unsignedTest && feed !== RELEASE_DOWNLOADS) throw Error('Distribution builds must use the release repository');
  if (platform === 'win32' && !unsignedTest && !publisher?.trim()) throw Error('Set LUCIDITY_WINDOWS_PUBLISHER or use --unsigned-test for local acceptance');
  const channel = `stable-${platform}-${arch}`;
  return {
    appId: 'com.opencore.lucidity.code', productName: 'Lucidity Code', electronVersion,
    directories: { app: application, output },
    files: ['dist/**/*', 'dist-main/**/*', 'assets/**/*', 'build.json', 'package.json', 'LICENSE', '!**/*.map', '!**/node_modules/**'],
    // All dependencies are bundled by Vite/esbuild. This hook tells the pinned
    // builder not to collect dependencies from ancestor workspace manifests.
    // npmRebuild must be true for beforeBuild to run; returning false skips it.
    asar: true, npmRebuild: true, beforeBuild: async () => false, forceCodeSigning: !unsignedTest,
    publish: [{ provider: 'generic', url: url.href, channel }],
    generateUpdatesFilesForAllChannels: false,
    artifactName: `Lucidity-Code-\${version}-${platform}-\${arch}.\${ext}`,
    win: {
      target: 'nsis', icon: path.join(desktop, 'assets/icon.ico'),
      verifyUpdateCodeSignature: !unsignedTest,
      ...(platform === 'win32' && !unsignedTest ? { signtoolOptions: { publisherName: publisher.trim() } } : {}),
    },
    nsis: { oneClick: true, perMachine: false, allowElevation: false, deleteAppDataOnUninstall: false },
    mac: {
      target: ['dmg', 'zip'], icon: path.join(desktop, 'assets/icon.icns'),
      category: 'public.app-category.developer-tools', hardenedRuntime: true,
      notarize: !unsignedTest,
      ...(unsignedTest ? { identity: '-' } : {}),
    },
  };
}

export function updateMetadataName(platform, arch) {
  return `stable-${platform}-${arch}${platform === 'darwin' ? '-mac' : ''}.yml`;
}
