const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
const config = require('./metro.config.cjs');
config.server.port = process.env.LUCIDITY_PORT ? Number(process.env.LUCIDITY_PORT) + 1 : 8099;
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance(middleware, server);
  return (req, res, done) => {
    if (req.url === '/status') return res.end('packager-status:running');
    next(req, res, done);
  };
};
Metro.runServer(config, { host: '127.0.0.1' }).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
