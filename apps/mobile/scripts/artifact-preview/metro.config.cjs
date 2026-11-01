const path = require('node:path');
const { createReadStream } = require('node:fs');
const config = require('../../metro.config.js');
config.server.port = 4241;
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance(middleware, server);
  return (req, res, done) => {
    const font = /^\/__preview\/font\/(400Regular|500Medium|600SemiBold|700Bold|800ExtraBold)$/.exec(req.url);
    if (font) {
      res.setHeader('Content-Type', 'font/ttf');
      return createReadStream(require.resolve(`@expo-google-fonts/dm-sans/${font[1]}/DMSans_${font[1]}.ttf`)).pipe(res);
    }
    if (req.url === '/status') return res.end('packager-status:running');
    if (req.url === '/__preview/report.pdf') return createReadStream(path.join(__dirname, 'report.pdf')).pipe(res);
    if (req.url === '/__preview/project.png') return createReadStream(path.resolve(__dirname, '../../../../docs/assets/ui/2026-10-24/project-header-dark.png')).pipe(res);
    next(req, res, done);
  };
};
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = url => {
  const result = rewrite(url);
  if (!url.includes('/.expo/.virtual-metro-entry.bundle') && !url.includes('/expo-router/entry.bundle')) return result;
  const target = new URL(result, 'http://localhost:4241');
  target.pathname = '/apps/mobile/scripts/artifact-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (process.env.LUCIDITY_COMPACT_PREVIEW === '1' && name === '@/lib/responsive') return { type: 'sourceFile', filePath: path.join(__dirname, 'compact-responsive.ts') };
  if (name === 'expo-secure-store') return { type: 'sourceFile', filePath: path.join(__dirname, 'secure-store.ts') };
  if (name.startsWith('@babel/runtime/')) return { type: 'sourceFile', filePath: require.resolve(name, { paths: [path.dirname(require.resolve('react-native/package.json'))] }) };
  if (name === '@react-native/assets-registry/registry') return { type: 'sourceFile', filePath: require.resolve(name, { paths: [require.resolve('react-native')] }) };
  if (['expo-router', '@/lib/notes', '@/stores/envStore'].includes(name)) return { type: 'sourceFile', filePath: path.join(__dirname, 'mocks.tsx') };
  return resolve(context, name.startsWith('@/') ? path.resolve(__dirname, '../..', name.slice(2)) : name, platform);
};
module.exports = config;
if (require.main === module) {
  const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
  Metro.runServer(config, { host: '127.0.0.1' }).catch(console.error);
}
