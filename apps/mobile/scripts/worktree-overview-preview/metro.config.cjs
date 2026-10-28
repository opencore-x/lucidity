process.env.APP_ENV = 'development';
const config = require('../chat-switch-preview/metro.config.cjs');
config.server.port = Number(process.env.LUCIDITY_PORT || 4100) + 1;
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = url => rewrite(url).replace('/chat-switch-preview/index.bundle', '/worktree-overview-preview/index.bundle');
module.exports = config;
if (require.main === module) {
  const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
