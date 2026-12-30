import path from 'node:path';

export const DESKTOP_RELEASE_REPO = 'opencore-x/lucidity';
export const RELEASE_DOWNLOADS = `https://github.com/${DESKTOP_RELEASE_REPO}/releases/latest/download/`;

export const WINDOWS_TESTER_DOWNLOADS = `https://github.com/${DESKTOP_RELEASE_REPO}/releases/download/windows-tester/`;

export const windowsProduct = 'Lucidity Build';
export const windowsTesterProduct = 'Lucidity Build (Tester)';

export function installerConfig({ desktop, application, output, electronVersion, platform, arch, unsignedTest = false, windowsTester = false, publisher, feed = windowsTester ? WINDOWS_TESTER_DOWNLOADS : RELEASE_DOWNLOADS }) {
  if (!['darwin', 'win32'].includes(platform) || !['arm64', 'x64'].includes(arch)) throw Error('Unsupported installer target');
  if (windowsTester && (!unsignedTest || platform !== 'win32' || arch !== 'x64' || feed !== WINDOWS_TESTER_DOWNLOADS))
    throw Error('Windows testers require explicit unsigned Windows x64 packaging and the tester feed');
  const url = new URL(feed);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw Error('The update feed must be HTTPS without credentials, query or fragment');
  if (!unsignedTest && feed !== RELEASE_DOWNLOADS) throw Error('Distribution builds must use the release repository');
  if (platform === 'win32' && !unsignedTest && !publisher?.trim()) throw Error('Set LUCIDITY_WINDOWS_PUBLISHER or use --unsigned-test for local acceptance');
  // NSIS may match running apps by filename. Never share one across channels.
  const windowsName = windowsTester ? windowsTesterProduct : windowsProduct;
  const channel = `${windowsTester ? "tester" : "stable"}-${platform}-${arch}`;
  return {
    appId: windowsTester ? 'com.opencore.lucidity.code.tester' : 'com.opencore.lucidity.code',
    productName: platform === 'win32' ? windowsName : 'Lucidity', electronVersion,
    // Mac: written to CFBundleURLTypes. Windows NSIS ignores this; the app
    // registers the schemes itself. GitHub reuses the existing account-link callback.
    protocols: [{ name: 'Lucidity Build', schemes: ['lucidity-build', 'lucidity'] }],
    executableName: platform === 'win32' ? windowsName : 'Lucidity Code',
    directories: { app: application, output },
    files: ['dist/**/*', 'dist-main/**/*', 'assets/**/*', 'build.json', 'package.json', 'LICENSE', '!**/*.map', '!**/node_modules/**'],
    // All dependencies are bundled by Vite/esbuild. This hook tells the pinned
    // builder not to collect dependencies from ancestor workspace manifests.
    // npmRebuild must be true for beforeBuild to run; returning false skips it.
    asar: true, npmRebuild: true, beforeBuild: async () => false, forceCodeSigning: !unsignedTest,
    // The builder embeds the ASAR hash and flips these before OS signing.
    // The desktop does not use Electron as a Node CLI or fork child processes.
    electronFuses: {
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    },
    publish: [{ provider: 'generic', url: url.href, channel }],
    generateUpdatesFilesForAllChannels: false,
    artifactName: platform === 'win32'
      ? 'Lucidity-Build-${version}-windows-${arch}.${ext}'
      : 'Lucidity-Code-${version}-darwin-${arch}.${ext}',
    win: {
      target: 'nsis', icon: path.join(desktop, 'assets/icon.ico'),
      verifyUpdateCodeSignature: !unsignedTest,
      ...(platform === 'win32' && !unsignedTest ? { signtoolOptions: { publisherName: publisher.trim() } } : {}),
    },
    nsis: { oneClick: true, perMachine: false, allowElevation: false, deleteAppDataOnUninstall: false,
      // These filenames share a directory even though the channels have separate app IDs.
      shortcutName: windowsName,
      uninstallDisplayName: windowsName },
    mac: {
      target: ['dmg', 'zip'], icon: path.join(desktop, 'assets/icon.icns'),
      category: 'public.app-category.developer-tools', hardenedRuntime: true,
      notarize: !unsignedTest,
      // The executable name also sets the .app filename. Keep CFBundleName
      // aligned with the helper names generated from productName.
      executableName: 'Lucidity Build',
      extendInfo: {
        CFBundleDisplayName: 'Lucidity Build',
        NSLocalNetworkUsageDescription: 'Lucidity downloads chat attachments and reads conversations directly from your paired computer on this network.',
        NSBonjourServices: ['_lucidity-reads._tcp'],
      },
      // The Wi-Fi key helper. It only runs when the paired LAN switch is on.
      extraResources: [{ from: path.join(desktop, 'dist-native', arch, 'lucidity-lan-helper'), to: 'lucidity-lan-helper' }],
      ...(unsignedTest ? { identity: '-' } : {}),
    },
  };
}

export function updateMetadataName(platform, arch, windowsTester = false) {
  return `${windowsTester ? "tester" : "stable"}-${platform}-${arch}${platform === 'darwin' ? '-mac' : ''}.yml`;
}

// The pinned builder otherwise logs a warning and skips notarization when no
// credentials are configured, even when mac.notarize is true.
export function requireNotarizationCredentials(env) {
  if (env.APPLE_ID || env.APPLE_APP_SPECIFIC_PASSWORD) {
    if (env.APPLE_ID?.trim() && env.APPLE_APP_SPECIFIC_PASSWORD?.trim() && env.APPLE_TEAM_ID?.trim()) return;
    throw Error('Mac distribution requires APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID together');
  }
  if (env.APPLE_API_KEY || env.APPLE_API_KEY_ID || env.APPLE_API_ISSUER) {
    if (env.APPLE_API_KEY?.trim() && env.APPLE_API_KEY_ID?.trim() && env.APPLE_API_ISSUER?.trim()) return;
    throw Error('Mac distribution requires APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER together');
  }
  if (env.APPLE_KEYCHAIN_PROFILE?.trim()) return;
  throw Error('Mac distribution requires notarization credentials; set APPLE_KEYCHAIN_PROFILE or complete Apple API credentials');
}
