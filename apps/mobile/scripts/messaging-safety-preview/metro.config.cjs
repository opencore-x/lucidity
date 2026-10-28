const path = require('node:path');
const config = require('../../metro.config.js');
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance(middleware, server);
  return (req, res, done) => {
    if (req.url === '/status') { res.end('packager-status:running'); return; }
    next(req, res, done);
  };
};
config.server.port = 8123;
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) => {
  const result = rewrite(url);
  if (!url.includes('/.expo/.virtual-metro-entry.bundle') && !url.includes('/expo-router/entry.bundle')) return result;
  const target = new URL(result, 'http://localhost:8123');
  target.pathname = '/apps/mobile/scripts/messaging-safety-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
const mocks = { 'expo-router': 'router.ts', '@/api/client': 'api.ts', '@/hooks/useMe': 'me.ts' };
config.resolver.resolveRequest = (context, name, platform) => {
  if (name.startsWith('@babel/runtime/')) return { type: 'sourceFile', filePath: require.resolve(name, { paths: [require.resolve('react-native')] }) };
  if (name === '@react-native/assets-registry/registry') return { type: 'sourceFile', filePath: require.resolve(name, { paths: [require.resolve('react-native')] }) };
  if (name === './client' && context.originModulePath.endsWith('/api/messaging-safety.ts')) return { type: 'sourceFile', filePath: path.join(__dirname, 'api.ts') };
  if (mocks[name]) return { type: 'sourceFile', filePath: path.join(__dirname, mocks[name]) };
  return resolve(context, name.startsWith('@/') ? path.resolve(__dirname, '../..', name.slice(2)) : name, platform);
};
module.exports = config;
