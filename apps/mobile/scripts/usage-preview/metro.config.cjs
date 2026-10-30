const path = require('node:path');
const config = require('../../metro.config.js');
const { createReadStream } = require('node:fs');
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
    if (req.url === '/status') {
      res.end('packager-status:running');
      return;
    }
    next(req, res, done);
  };
};
const rewrite = config.server.rewriteRequestUrl;
config.server.port = process.env.LUCIDITY_PORT ? Number(process.env.LUCIDITY_PORT) + 1 : 8123;
config.server.rewriteRequestUrl = (url) => {
  const result = rewrite(url);
  if (
    !url.includes('/.expo/.virtual-metro-entry.bundle') &&
    !url.includes('/expo-router/entry.bundle')
  )
    return result;
  const target = new URL(result, 'http://localhost:8123');
  target.pathname = '/apps/mobile/scripts/usage-preview/index.bundle';
  return result.startsWith('/')
    ? target.pathname + target.search
    : target.toString();
};
const resolve = config.resolver.resolveRequest;
const mocks = {
  '@clerk/clerk-expo': 'mocks.ts',
  '@/api/client': 'mocks.ts',
  '@/lib/roomClient': 'mocks.ts',
  '@/stores/computerStore': 'mocks.ts',
};
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === '@react-native/assets-registry/registry')
    return {
      type: 'sourceFile',
      filePath: require.resolve(name, {
        paths: [require.resolve('react-native')],
      }),
    };
  if (mocks[name])
    return { type: 'sourceFile', filePath: path.join(__dirname, mocks[name]) };
  return resolve(
    context,
    name.startsWith('@/')
      ? path.resolve(__dirname, '../..', name.slice(2))
      : name,
    platform,
  );
};
module.exports = config;
