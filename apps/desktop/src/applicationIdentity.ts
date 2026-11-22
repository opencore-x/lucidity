/** Display branding can change without moving an installed account's profile. */
export function applicationIdentity(packaged: boolean, name: string, packageName?: string) {
  // Display branding is shared; the immutable package name keeps accounts isolated.
  const tester = packaged && (packageName === 'lucidity-code-tester' || ['Lucidity Code Tester', 'Lucidity . Beta'].includes(name));
  return {
    name: 'Lucidity',
    profile: tester ? 'Lucidity Code Tester' : 'Lucidity Code',
  };
}
