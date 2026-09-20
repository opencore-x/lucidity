const path = require('node:path');
const config = require('../../metro.config.js');
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) => {
  const result = rewrite(url);
  if (!url.includes('/.expo/.virtual-metro-entry.bundle')) return result;
  const target = new URL(result, 'http://localhost:8097');
  target.pathname = '/apps/mobile/scripts/habit-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
const mocks = { 'expo-router': 'router.ts', '@/hooks/useCardStudio': 'studio.ts' };
config.resolver.resolveRequest = (context, name, platform) =>
  mocks[name]
    ? { type: 'sourceFile', filePath: path.join(__dirname, mocks[name]) }
    : resolve(context, name, platform);
module.exports = config;
