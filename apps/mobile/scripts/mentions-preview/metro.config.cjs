const path = require('node:path');
const config = require('../../metro.config.js');
config.server.port = 4221;
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance(middleware, server);
  return (req, res, done) => {
    if (req.url === '/status') return res.end('packager-status:running');
    next(req, res, done);
  };
};
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) => {
  const result = rewrite(url);
  if (
    !url.includes('/.expo/.virtual-metro-entry.bundle') &&
    !url.includes('/expo-router/entry.bundle')
  )
    return result;
  const target = new URL(result, 'http://localhost:4221');
  target.pathname = '/apps/mobile/scripts/mentions-preview/index.bundle';
  return result.startsWith('/')
    ? target.pathname + target.search
    : target.toString();
};
const resolve = config.resolver.resolveRequest;
const apiClient = path.resolve(__dirname, '../../api/client.ts');
const mocks = new Set([
  'expo-router',
  '@/hooks/useConversations',
  '@/hooks/useMe',
  '@/hooks/useMessagingSafety',
  '@/hooks/useVoiceInput',
  '@/hooks/useQuickAdd',
  '@/stores/envStore',
]);
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === '@react-native/assets-registry/registry')
    return {
      type: 'sourceFile',
      filePath: require.resolve(name, {
        paths: [require.resolve('react-native')],
      }),
    };
  if (mocks.has(name))
    return { type: 'sourceFile', filePath: path.join(__dirname, 'mocks.tsx') };
  if (name === '@clerk/clerk-expo')
    return {
      type: 'sourceFile',
      filePath: path.join(__dirname, '../android-task-preview/clerk.ts'),
    };
  if (name === '@/lib/notifications')
    return {
      type: 'sourceFile',
      filePath: path.join(
        __dirname,
        '../android-task-preview/notifications.ts',
      ),
    };
  const result = resolve(
    context,
    name.startsWith('@/')
      ? path.resolve(__dirname, '../..', name.slice(2))
      : name,
    platform,
  );
  return result.filePath === apiClient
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
