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
config.server.port = 4271;
config.server.rewriteRequestUrl = (url) => {
  const result = url;
  if (
    !url.includes('/.expo/.virtual-metro-entry.bundle') &&
    !url.includes('/expo-router/entry.bundle')
  )
    return result;
  const target = new URL(result, 'http://localhost:4271');
  target.pathname = process.env.ARCHIVE_NAV_PREVIEW
    ? '/apps/mobile/scripts/worktree-archive-preview/navigation.bundle'
    : '/apps/mobile/scripts/worktree-archive-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
const mocks = {
  'expo-router': process.env.ARCHIVE_NAV_PREVIEW ? 'router.ts' : 'mocks.ts',
  '@/lib/roomClient': 'mocks.ts',
  '@/stores/computerStore': 'mocks.ts',
  '@/hooks/useWorktreesContext': 'mocks.ts',
  ...(!process.env.ARCHIVE_NAV_PREVIEW ? { '@/components/tabbar/chrome': 'mocks.ts' } : {}),
  '@/hooks/useOrganizations': 'mocks.ts',
  '@/stores/navPrefsStore': 'mocks.ts',
};
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === '@react-native/assets-registry/registry' || name.startsWith('@babel/runtime/'))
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

if (require.main === module) {
  const Metro = require(
    require.resolve('metro', { paths: [require.resolve('expo/metro-config')] })
  );
  Metro.runServer(config, { host: process.env.ARCHIVE_PREVIEW_HOST || '127.0.0.1' }).catch(console.error);
}
