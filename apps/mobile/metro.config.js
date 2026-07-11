const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Whisper ships ggml `.bin` weights (and `.wav` samples) that Metro must treat as assets, not
// source (M8 #296).
config.resolver.assetExts.push('bin', 'wav');

module.exports = config;
