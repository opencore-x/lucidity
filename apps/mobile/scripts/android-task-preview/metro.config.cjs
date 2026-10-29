const path = require('node:path');
const { createReadStream } = require('node:fs');
const config = require('../../metro.config.js');
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance(middleware, server);
  return (req, res, done) => {
    const font = /^\/__preview\/font\/(400Regular|500Medium|600SemiBold|700Bold|800ExtraBold)$/.exec(req.url);
    if (font) {
      res.setHeader('Content-Type', 'font/ttf');
      createReadStream(require.resolve(`@expo-google-fonts/dm-sans/${font[1]}/DMSans_${font[1]}.ttf`)).pipe(res);
      return;
    }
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
  const target = new URL(result, 'http://localhost:8099');
  target.pathname = '/apps/mobile/scripts/android-task-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
const apiClient = path.resolve(__dirname, '../../api/client.ts');
config.resolver.resolveRequest = (context, name, platform) => {
  if (['@/hooks/useLucidAsk', '@/hooks/useWorktreesContext', '@/stores/computerStore', '@/stores/computerDraftStore'].includes(name))
    return { type: 'sourceFile', filePath: path.join(__dirname, 'computer.ts') };
  if (name === '@react-native/assets-registry/registry')
    return { type: 'sourceFile', filePath: require.resolve(name, { paths: [require.resolve('react-native')] }) };
  if (name === 'expo-secure-store')
    return { type: 'sourceFile', filePath: path.join(__dirname, 'secure-store.ts') };
  if (name === '@clerk/clerk-expo')
    return { type: 'sourceFile', filePath: path.join(__dirname, 'clerk.ts') };
  if (name === 'expo-router')
    return { type: 'sourceFile', filePath: path.join(__dirname, 'router.ts') };
  if (name === '@/lib/notifications')
    return { type: 'sourceFile', filePath: path.join(__dirname, 'notifications.ts') };
  const result = resolve(context, name.startsWith('@/') ? path.resolve(__dirname, '../..', name.slice(2)) : name, platform);
  return result.filePath === apiClient
    ? { type: 'sourceFile', filePath: path.join(__dirname, 'api.ts') }
    : result;
};
module.exports = config;
