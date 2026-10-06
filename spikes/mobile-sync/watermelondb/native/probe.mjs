import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const packagePath = require.resolve('@nozbe/watermelondb/package.json');
const base = packagePath.slice(0, -'package.json'.length);
const read = file => readFileSync(base + file, 'utf8');
const result = {
  testedAt: new Date().toISOString(), watermelondb: JSON.parse(read('package.json')).version,
  expo: '57.0.21', reactNative: '0.86.3', adapter: 'asynchronous native SQLite (jsi:false)',
  checks: {
    iosSimdjsonDependency: read('WatermelonDB.podspec').includes('s.dependency "simdjson"'),
    androidAutolink: read('react-native.config.js').includes("sourceDir: './native/android'"),
    androidNamespace: read('native/android/build.gradle').includes('namespace "com.nozbe.watermelondb"'),
    asynchronousNativeBridge: read('adapters/sqlite/makeDispatcher/index.native.js').includes('WMDatabaseBridge'),
    legacyJSIRuntimeDependency: read('native/ios/WatermelonDB/JSIInstaller.mm').includes('bridge.runtime'),
  },
  nativeBuild: 'untested', nativeLaunch: 'untested',
  note: 'Static package inspection only. Legacy JSI bridge access is avoided with jsi:false; async module compatibility still requires a native build and launch. RN 0.86.3 RCTBridge+Private.h retains RCTCxxBridge/runtime declarations.',
  sources: ['https://raw.githubusercontent.com/facebook/react-native/v0.86.3/packages/react-native/React/Base/RCTBridge%2BPrivate.h', 'https://watermelondb.dev/docs/Installation'],
};
writeFileSync(new URL('../results/native-source-probe.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
