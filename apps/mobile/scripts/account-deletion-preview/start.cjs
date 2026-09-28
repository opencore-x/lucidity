const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
const config = require('./metro.config.cjs');

Metro.runServer(config, { host: '127.0.0.1' })
  .then(() => console.log('Account deletion preview Metro on 127.0.0.1:8096'))
  .catch((error) => { console.error(error); process.exitCode = 1; });
