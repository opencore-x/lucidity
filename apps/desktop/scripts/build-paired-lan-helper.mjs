import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const shared = resolve(desktop, '../mobile/modules/paired-lan-ios/ios');

export function buildPairedLanHelper(output, arch = process.arch) {
  if (process.platform !== 'darwin') throw new Error('The paired LAN helper is built on macOS.');
  if (!['arm64', 'x64'].includes(arch)) throw new Error('Usage: build-paired-lan-helper.mjs [arm64|x64]');
  mkdirSync(dirname(output), { recursive: true });
  execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-O',
    '-target', `${arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macos12.3`,
    ...['AppleEnrollment', 'AppleIdentity', 'CertificateValidity', 'Discovery', 'EnrollmentLookup', 'HTTPS']
      .map(name => resolve(shared, `PairedLan${name}.swift`)),
    resolve(desktop, 'native/paired-lan/main.swift'), '-o', output], { stdio: 'inherit' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arch = process.argv[2] ?? process.arch;
  const output = resolve(desktop, 'dist-native', arch, 'lucidity-lan-helper');
  buildPairedLanHelper(output, arch);
  console.log(`Built ${output}`);
}
