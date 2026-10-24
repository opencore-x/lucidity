const path = require('node:path');
const config = require('../mentions-preview/metro.config.cjs');
config.server.port = 4231;
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) =>
  rewrite(url).replace(
    '/scripts/mentions-preview/index.bundle',
    '/scripts/lucid-preview/index.bundle',
  );
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const result = resolve(
    context,
    name === '@/hooks/useConversations'
      ? path.resolve(__dirname, '../../hooks/useConversations.ts')
      : name,
    platform,
  );
  return context.originModulePath !== path.join(__dirname, 'api.ts') &&
    result.filePath === path.resolve(__dirname, '../mentions-preview/api.ts')
    ? { type: 'sourceFile', filePath: path.join(__dirname, 'api.ts') }
    : result;
};
module.exports = config;
if (require.main === module) {
  const Metro = require(
    require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }),
  );
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
