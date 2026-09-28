const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
Metro.runServer(require('./metro.config.cjs'), { host: '127.0.0.1' })
  .then(() => console.log('Composer model fixture on 127.0.0.1:8099'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
