import { windowsProduct } from './installer-config.mjs';
export function validateStoreIdentity(value) {
  const fields = ['identityName', 'publisher', 'publisherDisplayName', 'packageVersion'];
  if (!value || Object.keys(value).sort().join() !== fields.sort().join()
    || fields.some(key => typeof value[key] !== 'string' || value[key] !== value[key].trim() || /[\0\r\n]/.test(value[key])))
    throw Error('Provide exact Partner Center identityName, publisher, publisherDisplayName and packageVersion strings');
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]{2,49}$/.test(value.identityName)
    || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(value.identityName)) throw Error('Invalid Store identityName');
  if (!/^CN=\S.*$/.test(value.publisher) || value.publisher.length > 8192) throw Error('Invalid Store publisher');
  if (!value.publisherDisplayName || value.publisherDisplayName.length > 256) throw Error('Invalid Store publisherDisplayName');
  const parts = value.packageVersion.split('.');
  if (parts.length !== 4 || parts.some(part => !/^(0|[1-9]\d*)$/.test(part) || Number(part) > 65535)
    || Number(parts[0]) === 0 || parts[3] !== '0')
    throw Error('Store packageVersion requires four integers, a nonzero major and a zero final component');
  return { ...value };
}

export function storePackageConfig({ identity, application, resources, output, electronVersion }) {
  identity = validateStoreIdentity(identity);
  return {
    appId: 'com.opencore.lucidity.code', productName: windowsProduct, executableName: windowsProduct, electronVersion,
    directories: { app: application, buildResources: resources, output },
    // The input is an already-audited unpacked candidate. No rebuild, signing,
    // update metadata or publication is performed by this conversion.
    npmRebuild: false, forceCodeSigning: false, publish: null,
    artifactName: `Lucidity-Store-${identity.packageVersion}-\${arch}.appx`,
    win: { target: 'appx', signExecutable: false, signAndEditExecutable: false },
    appx: { identityName: identity.identityName, publisher: identity.publisher,
      publisherDisplayName: identity.publisherDisplayName, applicationId: 'Lucidity', displayName: windowsProduct,
      setBuildNumber: false, electronUpdaterAware: false, backgroundColor: 'transparent',
      minVersion: '10.0.19041.0', maxVersionTested: '10.0.19045.0', languages: ['en-US'],
      capabilities: ['internetClient', 'runFullTrust'] },
  };
}
