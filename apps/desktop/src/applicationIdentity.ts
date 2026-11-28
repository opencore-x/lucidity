/** Display branding can change without moving an installed account's profile. */
export const desktopDisplayName = 'Lucidity Build';

export function applicationIdentity(packaged: boolean, name: string, packageName?: string) {
  // Keep the Electron name used by macOS Safe Storage and the existing profile directories.
  const tester = packaged && (packageName === 'lucidity-code-tester' || ['Lucidity Code Tester', 'Lucidity . Beta'].includes(name));
  return {
    name: 'Lucidity',
    profile: tester ? 'Lucidity Code Tester' : 'Lucidity Code',
  };
}
