const path = require('node:path');
const config = require('../../metro.config.js');
const rewrite = config.server.rewriteRequestUrl;
config.server.rewriteRequestUrl = (url) => {
  const result = rewrite(url);
  if (!url.includes('/.expo/.virtual-metro-entry.bundle') && !url.includes('/expo-router/entry.bundle')) return result;
  const target = new URL(result, 'http://localhost:4322');
  target.pathname = '/apps/mobile/scripts/android-release-preview/index.bundle';
  return result.startsWith('/') ? target.pathname + target.search : target.toString();
};
const resolve = config.resolver.resolveRequest;
const mocks = new Set(['@/hooks/useProjects', '@/hooks/useOrganizations', '@/hooks/useCommandScreen', '@/hooks/useStandup', '@/hooks/useRequests', '@/hooks/useVoiceInput', '@/lib/reportContent', './request-assignee-menu', 'expo-router', '@/hooks/useTabSlots', '@/stores/navPrefsStore', '@/components/tabbar/TabBarPreview', '@/components/tabbar/chrome']);
config.resolver.resolveRequest = (context, name, platform) => {
  if (name.startsWith('@babel/runtime/') || name === '@react-native/assets-registry/registry') return { type: 'sourceFile', filePath: require.resolve(name, { paths: [require.resolve('react-native')] }) };
  if (mocks.has(name)) return { type: 'sourceFile', filePath: path.join(__dirname, 'services.ts') };
  return resolve(context, name.startsWith('@/') ? path.resolve(__dirname, '../..', name.slice(2)) : name, platform);
};
module.exports = config;
