const path = require('node:path');
const config = require('../../metro.config.js');
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) => {
  const result = rewrite(url);
  if (!url.includes('/.expo/.virtual-metro-entry.bundle')) return result;
  const target = new URL(result, 'http://localhost:8094');
  target.pathname = '/apps/mobile/scripts/journal-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
const mocks = {
  'expo-router': 'router.tsx',
  'expo-router/entry': 'index.tsx',
  '@clerk/clerk-expo': 'auth.ts',
  'expo-secure-store': 'secure-store.ts',
  '@/hooks/useVoiceInput': 'voice.ts',
  '@/api/journalStorage': 'storage.ts',
  '@/lib/journal/vault': 'storage.ts',
  '@/api/journal': 'storage.ts',
  '@/api/proposals': 'storage.ts',
  '@/api/client': 'client.ts',
  '@/lib/journal/recovery': 'recovery.ts',
};
config.resolver.resolveRequest = (context, name, platform) =>
  mocks[name]
    ? { type: 'sourceFile', filePath: path.join(__dirname, mocks[name]) }
    : resolve(context, name, platform);
module.exports = config;
