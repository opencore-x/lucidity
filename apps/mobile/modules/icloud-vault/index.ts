// Re-export the native module. On web, it will be resolved to ICloudVaultModule.web.ts
// and on native platforms to ICloudVaultModule.ts
export { default } from './src/ICloudVaultModule';
export * from './src/ICloudVault.types';
