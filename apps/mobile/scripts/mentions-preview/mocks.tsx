import * as React from 'react';
import {
  createNavigationContainerRef,
  useNavigation,
  useRoute,
} from 'expo-router/react-navigation';
import { tasks, me, actor, commentId } from './api';
export const navigationRef = createNavigationContainerRef<any>();
function Screen({ options }: { options: any }) {
  const navigation = useNavigation();
  React.useLayoutEffect(() => {
    navigation.setOptions(options);
  }, [navigation, options]);
  return null;
}
export const Stack = { Screen };
export const useFocusEffect = React.useEffect;
export const useLocalSearchParams = () => useRoute().params ?? {};
const router = {
  push: (target: any) =>
    navigationRef.navigate('destination', { target: JSON.stringify(target) }),
};
export const useRouter = () => router;
export const useMyUserId = () => me.id;
export const useMe = () => ({ data: me });
export const useConversations = () => ({
  data: [{ id: 'thread', otherUser: actor }],
});
export const useMessages = () => ({
  data: [
    {
      id: '01900000-0000-7000-8000-000000000199',
      conversationId: 'thread',
      senderUserId: actor.id,
      senderKind: 'human',
      content:
        'Ankit mentioned @himanshu in APP-42\n@himanshu can you check the measurements before tomorrow’s site visit?',
      taskId: tasks[0].id,
      commentId,
      authorName: actor.name,
      authorHandle: actor.handle,
    },
  ],
  isLoading: false,
  refetch: async () => {},
});
export const useSendMessage = () => ({ mutateAsync: async () => {} });
export const useMarkRead = () => ({ mutateAsync: async () => {} });
export const useReceipts = () => ({ data: [] });
export const useTypingPing = () => () => {};
export const newMessageId = () => 'fixture';
export const useMessagingSafety = () => ({
  data: { canMessage: true },
  refetch: async () => {},
});
export const useVoiceInput = () => ({ supported: false });
export const useQuickAdd = () => null;
export const useEnvStore = (select: any) => select({ voiceMode: false });
