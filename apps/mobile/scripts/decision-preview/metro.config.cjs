// The production chat surface with sample decision cards. Port is LUCIDITY_PORT + 1.
const path = require('node:path');
const config = require('../code-empty-preview/metro.config.cjs');
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) =>
  name === '@/api/tasks' || name === '@/api/comments'
    ? { type: 'sourceFile', filePath: path.join(__dirname, 'api.ts') }
    : resolve(context, name, platform);
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) =>
  rewrite(url).replace('/code-empty-preview/index.bundle', '/decision-preview/index.bundle');
module.exports = config;
if (require.main === module) {
  const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
