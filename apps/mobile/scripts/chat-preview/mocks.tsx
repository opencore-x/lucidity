import * as React from 'react';
import { createNavigationContainerRef, useNavigation, useRoute, useNavigationState } from 'expo-router/react-navigation';
export const navigationRef = createNavigationContainerRef<any>();
function Screen({ options }: { options: any }) {
  const navigation = useNavigation();
  React.useLayoutEffect(() => { navigation.setOptions(options); }, [navigation, options]);
  return null;
}
export const Stack = { Screen };
export const useLocalSearchParams = () => useRoute().params ?? {};
const router = { push: (target: any) => navigationRef.navigate('destination', {
  title: typeof target === 'string' ? 'Profile' : 'Privacy settings', target: JSON.stringify(target),
}) };
export const useRouter = () => ({ ...router, navigate: router.push });
export const useMyUserId = () => '01900000-0000-7000-8000-0000000000a2';
const other = { id: '01900000-0000-7000-8000-0000000000a1', name: 'Alice', handle: 'alice' };
export const useConversations = () => ({ data: [{ id: 'thread', otherUser: other }] });
const history = [{
  id: '01900000-0000-7000-8000-000000000011', conversationId: 'thread', senderUserId: other.id,
  senderKind: 'human', content: 'Alice assigned CT-1: Check the release notes before the team review',
  taskId: '01900000-0000-7000-8000-000000000001', authorName: 'Alice', authorHandle: 'alice',
}, {
  id: '01900000-0000-7000-8000-000000000012', conversationId: 'thread', senderUserId: other.id,
  senderKind: 'human', content: 'Incoming messages are readable.',
  authorName: 'Alice', authorHandle: 'alice',
}, {
  id: '01900000-0000-7000-8000-000000000013', conversationId: 'thread', senderUserId: other.id,
  senderKind: 'human', content: 'This longer incoming message wraps across several lines and keeps its Report message action when you touch and hold it.',
  authorName: 'Alice', authorHandle: 'alice',
}, {
  id: '01900000-0000-7000-8000-000000000014', conversationId: 'thread', senderUserId: '01900000-0000-7000-8000-0000000000a2',
  senderKind: 'human', content: 'I can read both incoming messages.', authorName: 'Bob', authorHandle: 'bob',
}];
export const useMessages = () => ({ data: history, isLoading: false, refetch: async () => {} });
export const useSendMessage = () => ({ mutateAsync: async () => {} });
export const useMarkRead = () => ({ mutateAsync: async () => {} });
export const useReceipts = () => ({ data: [] });
export const useTypingPing = () => () => {};
export const newMessageId = () => 'fixture';
export const useMessagingSafety = () => ({ data: { canMessage: true }, refetch: async () => {} });
export const useVoiceInput = () => ({ supported: false });
export const useQuickAdd = () => null;
export const useEnvStore = (select: any) => select({ voiceMode: false });
export const tasksApi = { get: async (id: string) => ({ id, title: 'Check the release notes before the team review' }) };

export const useOrganizations = () => ({ data: [] });
export function usePathname() {
  return useNavigationState((state) => {
    let route: any = state.routes[state.index ?? 0];
    while (route?.state) route = route.state.routes[route.state.index ?? 0];
    return route?.name === 'conversation' ? '/chat/thread' : route?.name === 'chat' ? '/chat' : '/';
  });
}
