module.exports = {
  expo: {
    name: 'Watermelon Pilot', slug: 'watermelon-pilot', version: '0.0.0',
    ios: { bundleIdentifier: 'my.lucidity.syncpilot.watermelon' },
    android: { package: 'my.lucidity.syncpilot.watermelon' },
    plugins: ['./withWatermelon.js'],
  },
};
