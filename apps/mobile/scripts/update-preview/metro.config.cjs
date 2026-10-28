const path = require('node:path');
process.env.APP_ENV = 'development';
const config = require('../artifact-preview/metro.config.cjs');
config.server.port = 4261;
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) => rewrite(url).replace('/artifact-preview/index.bundle', '/update-preview/index.bundle');
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => name === '@/hooks/useComputerUpdates'
  ? { type: 'sourceFile', filePath: path.join(__dirname, 'state.tsx') } : resolve(context, name, platform);
module.exports = config;
if (require.main === module) {
  const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
