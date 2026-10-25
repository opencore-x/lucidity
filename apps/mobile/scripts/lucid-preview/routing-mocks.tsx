import { navigationRef } from '../mentions-preview/mocks';
export {
  Stack,
  useFocusEffect,
  useLocalSearchParams,
} from '../mentions-preview/mocks';
export const useLucid = () => ({ openRepo: (_id: string) => {} });
const navigate = (target: any) =>
  navigationRef.navigate(
    target.pathname === '/lucid/[id]' ? 'privateReply' : target.pathname === '/followups/[id]'
      ? 'followup'
      : target.pathname === '/followups'
        ? 'followups'
        : target.pathname === '/chat/[id]'
          ? 'chat'
          : target.pathname === '/repository-routing/[id]'
            ? 'repository'
            : 'destination',
    target.params ?? {},
  );
export const useRouter = () => ({ push: navigate, navigate });
