const path = require('node:path');
const config = require('../../metro.config.js');
const resolve = config.resolver.resolveRequest;
const mocks = new Set([
  'expo-router',
  '@/hooks/useOrganizations',
  '@/stores/navPrefsStore',
  '@/stores/envStore',
  '@/stores/actStore',
]);
config.resolver.resolveRequest = (context, name, platform) => {
  if (name.startsWith('@babel/runtime/') || name === '@react-native/assets-registry/registry')
    return { type: 'sourceFile', filePath: require.resolve(name, { paths: [require.resolve('react-native')] }) };
  if (mocks.has(name))
    return { type: 'sourceFile', filePath: path.join(__dirname, 'mocks.ts') };
  return resolve(
    context,
    name.startsWith('@/')
      ? path.resolve(__dirname, '../..', name.slice(2))
      : name,
    platform,
  );
};
config.server.port = 8108;
config.maxWorkers = 2;
module.exports = config;
if (require.main === module) {
  const Metro = require(
    require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }),
  );
  Metro.runServer(config, { host: '127.0.0.1' }).then(() =>
    console.log('Native fan fixture on 8108'),
  );
}
