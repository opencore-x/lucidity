import { create } from 'zustand';
export const useFixture = create(() => ({
  pathname: '/',
  route: '(code)',
  last: 'Code',
}));
export const useNavPrefsStore = create(() => ({
  barSlots: ['dash', 'search', 'code', 'chat', 'notes'],
}));
export const useOrganizations = () => ({ data: [{ id: 'fixture-team' }] });
export const useEnvStore = (select: (state: any) => unknown) =>
  select({ autoHandoffTrial: false, voiceTarget: 'voice' });
export const useActStore = (select: (state: any) => unknown) => select({ target: 'voice' });
export const usePathname = () => useFixture((state) => state.pathname);
export const useRouter = () => ({
  navigate: (pathname: string) => useFixture.setState({ pathname, last: pathname }),
});
