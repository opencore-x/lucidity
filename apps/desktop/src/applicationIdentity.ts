/** Display branding can change without moving an installed account's profile. */
export function applicationIdentity(packaged: boolean, name: string) {
  const tester = packaged && ['Lucidity Code Tester', 'Lucidity . Beta'].includes(name);
  return {
    name: tester ? 'Lucidity . Beta' : 'Lucidity Code',
    profile: tester ? 'Lucidity Code Tester' : 'Lucidity Code',
  };
}
