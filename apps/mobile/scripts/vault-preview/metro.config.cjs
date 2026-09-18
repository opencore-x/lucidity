// Isolated visual-test entry; production Metro configuration is unchanged.
const path = require('node:path');
const config = require('../../metro.config.js');
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) => {
  const result = rewrite(url);
  if (!url.includes('/.expo/.virtual-metro-entry.bundle')) return result;
  const target = new URL(result, 'http://localhost:8093');
  target.pathname = '/apps/mobile/scripts/vault-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (
    context.originModulePath.endsWith('/components/user-menu.tsx') &&
    ['@clerk/clerk-expo', 'expo-router', '@/hooks/useMe', '@/hooks/useNotifications'].includes(name)
  )
    return { type: 'sourceFile', filePath: path.join(__dirname, 'account-fixture.ts') };
  if (name === 'expo-router/entry')
    return { type: 'sourceFile', filePath: path.join(__dirname, 'index.tsx') };
  return resolve(context, name, platform);
};
module.exports = config;
