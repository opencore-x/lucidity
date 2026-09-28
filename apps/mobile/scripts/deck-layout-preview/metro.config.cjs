const path = require('node:path');
const config = require('../../metro.config.js');
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance(middleware, server);
  return (req, res, done) => {
    if (req.url === '/status') {
      res.end('packager-status:running');
      return;
    }
    next(req, res, done);
  };
};
const rewrite = config.server.rewriteRequestUrl;
config.server.port = 8099;
config.server.rewriteRequestUrl = (url) => {
  const result = rewrite(url);
  if (
    !url.includes('/.expo/.virtual-metro-entry.bundle') &&
    !url.includes('/expo-router/entry.bundle')
  )
    return result;
  const target = new URL(result, 'http://localhost:8099');
  target.pathname = '/apps/mobile/scripts/deck-layout-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
const mocks = {
  'expo-router': 'router.tsx',
  '@/hooks/useCardStudio': '../habit-preview/studio.ts',
  '@/components/native/deck/registry': 'mocks.tsx',
  '@/hooks/useOrganizations': 'mocks.tsx',
  '@/hooks/useAttention': 'mocks.tsx',
  '@/components/automations/controls': 'mocks.tsx',
  '@/stores/automationStore': 'mocks.tsx',
  '@/components/user-menu': 'mocks.tsx',
};
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === '@react-native/assets-registry/registry')
    return {
      type: 'sourceFile',
      filePath: require.resolve(name, { paths: [require.resolve('react-native')] }),
    };
  if (mocks[name]) return { type: 'sourceFile', filePath: path.join(__dirname, mocks[name]) };
  return resolve(
    context,
    name.startsWith('@/') ? path.resolve(__dirname, '../..', name.slice(2)) : name,
    platform
  );
};
module.exports = config;
