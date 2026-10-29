const path = require('node:path');
const config = require('../artifact-preview/metro.config.cjs');
config.server.port = 4431;
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = url => rewrite(url).replace('/artifact-preview/index.bundle', '/worktree-lifecycle-preview/index.bundle');
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => [
  '@clerk/clerk-expo', '@/lib/roomClient', '@/lib/worktreeStore', '@/stores/computerStore',
  '@/hooks/useComputerUpdates', '@/components/tabbar/chrome', 'expo-router',
].includes(name) ? { type: 'sourceFile', filePath: path.join(__dirname, 'mocks.ts') } : resolve(context, name, platform);
module.exports = config;
if (require.main === module) {
  const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
