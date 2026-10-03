import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// CocoaPods skips prepare_command for autolinked path pods. Prepare the pinned
// library before EAS runs pod install on its fresh checkout.
if (process.env.EAS_BUILD_PLATFORM === 'ios') {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve('react-native-audio-api/package.json'));
  execFileSync('bash', ['scripts/download-prebuilt-binaries.sh', 'ios'], {
    cwd: root,
    stdio: 'inherit',
  });

  const external = join(root, 'common/cpp/audioapi/external');
  const required = [
    ...['libavcodec', 'libavformat', 'libavutil', 'libswresample'].map(
      (name) => `ffmpeg_ios/${name}.xcframework/Info.plist`,
    ),
    ...['iphoneos', 'iphonesimulator'].flatMap((platform) =>
      ['libopusfile', 'libopus', 'libogg', 'libvorbis', 'libvorbisenc', 'libvorbisfile'].map(
        (name) => `${platform}/${name}.a`,
      ),
    ),
  ];
  const missing = required.filter((file) => !existsSync(join(external, file)));
  if (missing.length) {
    throw new Error(`Audio library preparation is incomplete: ${missing.join(', ')}`);
  }
  console.log('Prepared iOS audio libraries for CocoaPods.');
}
