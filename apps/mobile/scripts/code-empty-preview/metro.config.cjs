const config = require('../chat-switch-preview/metro.config.cjs');
const path = require('node:path');
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (['@/lib/roomClient', '@/stores/computerStore'].includes(name))
    return { type: 'sourceFile', filePath: path.join(__dirname, 'mocks.ts') };
  return resolve(context, name, platform);
};
config.server.port = Number(process.env.LUCIDITY_PORT || 4380) + 1;
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) =>
  rewrite(url).replace(
    '/chat-switch-preview/index.bundle',
    '/code-empty-preview/index.bundle',
  );
module.exports = config;
if (require.main === module) {
  const Metro = require(
    require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }),
  );
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
