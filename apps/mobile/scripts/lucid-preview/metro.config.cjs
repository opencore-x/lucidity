const path = require('node:path');
const { createReadStream } = require('node:fs');
const config = require('../mentions-preview/metro.config.cjs');
config.server.port = 4231;
// Android normalizes ../ in pnpm's asset URLs. Serve only these preview fonts.
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance(middleware, server);
  return (req, res, done) => {
    const font =
      /^\/__preview\/font\/(400Regular|500Medium|600SemiBold|700Bold|800ExtraBold)$/.exec(
        req.url,
      );
    if (font) {
      res.setHeader('Content-Type', 'font/ttf');
      createReadStream(
        require.resolve(
          `@expo-google-fonts/dm-sans/${font[1]}/DMSans_${font[1]}.ttf`,
        ),
      ).pipe(res);
      return;
    }
    next(req, res, done);
  };
};
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) =>
  rewrite(url).replace(
    '/scripts/mentions-preview/index.bundle',
    '/scripts/lucid-preview/index.bundle',
  );
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === 'expo-notifications') return { type: 'sourceFile', filePath: path.join(__dirname, 'notification-response.ts') };
  if (name === '@/lib/notifications') return { type: 'sourceFile', filePath: path.join(__dirname, 'notifications.ts') };
  if (name === 'expo-router' || name === '@/hooks/useLucidAsk') return { type: 'sourceFile', filePath: path.join(__dirname, 'routing-mocks.tsx') };
  const result = resolve(
    context,
    name === '@/hooks/useConversations'
      ? path.resolve(__dirname, '../../hooks/useConversations.ts')
      : name,
    platform,
  );
  return context.originModulePath !== path.join(__dirname, 'api.ts') &&
    result.filePath === path.resolve(__dirname, '../mentions-preview/api.ts')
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
