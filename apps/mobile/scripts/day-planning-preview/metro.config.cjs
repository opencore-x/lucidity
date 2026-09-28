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
config.server.port = 8097;
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) => {
  const result = rewrite(url);
  if (!url.includes('/.expo/.virtual-metro-entry.bundle') && !url.includes('/expo-router/entry.bundle')) return result;
  const target = new URL(result, 'http://localhost:8097');
  target.pathname = '/apps/mobile/scripts/day-planning-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
const api = path.resolve(__dirname, '../../api/client.ts');
const thinking = path.resolve(__dirname, '../../lib/day-plan-thinking.ts');
const mocks = { '@clerk/clerk-expo': 'clerk.ts', 'expo-router': 'router.ts',
  '@/lib/notifications': '../android-task-preview/notifications.ts', '@/hooks/useVoiceInput': 'voice.ts' };
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === '@react-native/assets-registry/registry') return { type: 'sourceFile', filePath: require.resolve(name, { paths: [require.resolve('react-native')] }) };
  if (mocks[name]) return { type: 'sourceFile', filePath: path.join(__dirname, mocks[name]) };
  const result = resolve(context, name.startsWith('@/') ? path.resolve(__dirname, '../..', name.slice(2)) : name, platform);
  if (result.filePath === thinking) return { type: 'sourceFile', filePath: path.join(__dirname, 'thinking.ts') };
  return result.filePath === api ? { type: 'sourceFile', filePath: path.join(__dirname, 'api.ts') } : result;
};
module.exports = config;
