const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const repository = path.resolve(__dirname, '../../../..');
const sharedSource = path.join(repository, 'packages/shared/src');
config.watchFolders = [path.join(repository, 'apps/mobile/lib'), sharedSource];
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')];
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@lucidity/shared')
    moduleName = path.join(sharedSource, 'index.ts');
  // Shared normally compiles before Metro. Read its current TS sources in this
  // isolated fixture, retaining the package's Node ESM .js import semantics.
  if (
    context.originModulePath.startsWith(sharedSource + path.sep) &&
    moduleName.startsWith('.') &&
    moduleName.endsWith('.js')
  ) {
    moduleName = moduleName.slice(0, -3);
  }
  return context.resolveRequest(context, moduleName, platform);
};
module.exports = config;
