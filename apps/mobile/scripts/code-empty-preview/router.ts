import { Alert } from 'react-native';
import { parseConversationSources } from '../../lib/conversationSources';
import { useRouter as usePreviewRouter } from '../artifact-preview/mocks';
import { replyFixtureMessages } from './mocks';

export { useFocusEffect } from 'expo-router/react-navigation';
export {
  enableSampleFileActions, navigationRef, notesBackend, ROOM_API_URL, Stack, useEnvStore, useLocalSearchParams,
} from '../artifact-preview/mocks';

export function useRouter() {
  const router = usePreviewRouter();
  return { ...router, push: (target: Parameters<typeof router.push>[0]) => {
    if (target?.params?.messageReply !== '1') return router.push(target);
    const [source] = parseConversationSources(target.params.sources);
    const message = replyFixtureMessages.find(item => item.id === source?.messageId);
    Alert.alert('Original message', message?.text ?? 'This message is no longer available.');
  } };
}
