import { cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const platform = process.argv[2];
if (process.env.CI !== 'true' || !['ios', 'android'].includes(platform)) throw new Error('Use only in the disposable hosted native job.');
const mobile = join(root, 'apps/mobile');
const require = createRequire(join(mobile, 'package.json'));
const skia = dirname(require.resolve('@shopify/react-native-skia/package.json'));
const fromSkia = createRequire(join(skia, 'package.json'));
for (const target of platform === 'ios' ? ['ios', 'macos'] : ['android']) {
  const name = target === 'android' ? 'react-native-skia-android' : `react-native-skia-apple-${target}`;
  const destination = join(skia, 'libs', target);
  mkdirSync(destination, { recursive: true });
  cpSync(join(dirname(fromSkia.resolve(`${name}/package.json`)), 'libs'), destination, { recursive: true });
}
if (platform === 'ios') execFileSync(process.execPath, ['scripts/prepare-eas-ios-audio.mjs'], {
  cwd: mobile, stdio: 'inherit', env: { ...process.env, EAS_BUILD_PLATFORM: 'ios' },
});
