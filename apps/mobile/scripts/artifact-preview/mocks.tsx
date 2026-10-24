import * as React from 'react';
import { createNavigationContainerRef, useNavigation, useRoute } from 'expo-router/react-navigation';
import ICloudVault from '../../modules/icloud-vault';
import { createICloudBackend } from '../../lib/notes/createICloudBackend';
export const notesBackend = createICloudBackend(ICloudVault);
export const navigationRef = createNavigationContainerRef<any>();
function Screen({ options }: { options: any }) {
  const navigation = useNavigation();
  React.useLayoutEffect(() => { navigation.setOptions(options); }, [navigation, options]);
  return null;
}
export const Stack = { Screen };
export const useLocalSearchParams = () => useRoute().params ?? {};
export const useRouter = () => ({ push: (target: any) => navigationRef.navigate('notes', target.params ?? {}), back: () => navigationRef.goBack() });
export const useEnvStore = (select: any) => select({ voiceMode: false });
export const ROOM_API_URL = 'http://127.0.0.1:4240';
