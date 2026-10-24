const path = require('node:path');
process.env.APP_ENV = 'development';
process.env.EXPO_PUBLIC_API_URL = 'http://127.0.0.1:4250';
const config = require('../artifact-preview/metro.config.cjs');
config.server.port = 4251;
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) =>
  rewrite(url).replace(
    '/artifact-preview/index.bundle',
    '/chat-switch-preview/index.bundle',
  );
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === '@/lib/roomClient')
    return {
      type: 'sourceFile',
      filePath: path.join(__dirname, '../composer-model-preview/mocks.ts'),
    };
  return resolve(context, name, platform);
};
module.exports = config;
if (require.main === module) {
  const Metro = require(
    require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }),
  );
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
