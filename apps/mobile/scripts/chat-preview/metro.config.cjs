const path = require('node:path');
const { createReadStream } = require('node:fs');
const config = require('../../metro.config.js');
config.server.port = 4221;
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance(middleware, server);
  return (req, res, done) => {
    if (req.url === '/status') return res.end('packager-status:running');
    // Native URL loading normalizes the ../ segments in pnpm asset paths.
    // Serve only the five installed preview fonts, never arbitrary paths.
    const font = /\/@expo-google-fonts\/dm-sans\/(400Regular|500Medium|600SemiBold|700Bold|800ExtraBold)\/DMSans_\1\.ttf$/.exec(new URL(req.url, 'http://localhost').pathname);
    if (font) {
      res.setHeader('Content-Type', 'font/ttf');
      createReadStream(require.resolve(`@expo-google-fonts/dm-sans/${font[1]}/DMSans_${font[1]}.ttf`)).pipe(res);
      return;
    }
    next(req, res, done);
  };
};
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = url => {
  const result = rewrite(url);
  if (!url.includes('/.expo/.virtual-metro-entry.bundle') && !url.includes('/expo-router/entry.bundle')) return result;
  const target = new URL(result, 'http://localhost:4221');
  target.pathname = '/apps/mobile/scripts/chat-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
const mocks = new Set(['expo-router', '@/hooks/useOrganizations', '@/hooks/useConversations', '@/hooks/useMe', '@/hooks/useMessagingSafety', '@/hooks/useVoiceInput', '@/hooks/useQuickAdd', '@/stores/envStore', '@/api/tasks']);
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === 'expo-secure-store') return { type: 'sourceFile', filePath: path.join(__dirname, '../artifact-preview/secure-store.ts') };
  if (name === '@react-native/assets-registry/registry') return { type: 'sourceFile', filePath: require.resolve(name, { paths: [require.resolve('react-native')] }) };
  if (mocks.has(name)) return { type: 'sourceFile', filePath: path.join(__dirname, 'mocks.tsx') };
  return resolve(context, name.startsWith('@/') ? path.resolve(__dirname, '../..', name.slice(2)) : name, platform);
};
module.exports = config;
if (require.main === module) {
  const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
