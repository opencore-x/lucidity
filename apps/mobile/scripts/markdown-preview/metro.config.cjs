process.env.APP_ENV = 'development';
process.env.EXPO_PUBLIC_API_URL = 'http://127.0.0.1:4460';
const config = require('../artifact-preview/metro.config.cjs');
config.server.port = Number(process.env.LUCIDITY_PORT || 4460) + 1;
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = url => rewrite(url).replace('/artifact-preview/index.bundle', '/markdown-preview/index.bundle');
module.exports = config;
if (require.main === module) {
  const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
