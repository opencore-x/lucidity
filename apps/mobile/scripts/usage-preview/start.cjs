process.env.APP_ENV = 'development';
process.env.EXPO_PUBLIC_API_URL = 'http://127.0.0.1:8123';
const Metro = require(require.resolve('metro', { paths: [require.resolve('expo/metro-config')] }));
Metro.runServer(require('./metro.config.cjs'), { host: '127.0.0.1' })
  .then(() => console.log('Usage fixture on 127.0.0.1:8123'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
