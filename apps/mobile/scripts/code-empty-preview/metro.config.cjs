const config = require('../chat-switch-preview/metro.config.cjs');
const path = require('node:path');
const resolve = config.resolver.resolveRequest;
const imagePreupload = path.resolve(__dirname, '../../lib/imagePreupload.ts');
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === 'expo-router')
    return { type: 'sourceFile', filePath: path.join(__dirname, 'router.ts') };
  if (['@/lib/roomClient', '@/stores/computerStore', '@/hooks/useComputerUpdates'].includes(name)
    || (name === './roomClient' && context.originModulePath === imagePreupload))
    return { type: 'sourceFile', filePath: path.join(__dirname, 'mocks.ts') };
  return resolve(context, name, platform);
};
config.server.port = Number(process.env.LUCIDITY_PORT || 4380) + 1;
if (process.env.CI === 'true') {
  const reporter = config.reporter;
  const stages = new Set(['dep_graph_loading', 'dep_graph_loaded', 'bundle_build_started', 'bundle_build_done', 'bundle_build_failed']);
  config.reporter = { update(event) {
    reporter.update(event);
    if (stages.has(event.type)) console.log(`[keyboard-preview ${new Date().toISOString()}] ${event.type}`);
    if (event.type === 'bundling_error') console.error(event.error);
  } };
}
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
