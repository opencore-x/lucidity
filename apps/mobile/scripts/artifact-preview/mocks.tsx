import * as React from 'react';
import { Alert } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { createNavigationContainerRef, useNavigation, useRoute } from 'expo-router/react-navigation';
import ICloudVault from '../../modules/icloud-vault';
import { createICloudBackend } from '../../lib/notes/createICloudBackend';
let sampleFiles = false;
let sampleOpenDelay = 0;
export const enableSampleFileActions = (delay = 0) => { sampleFiles = true; sampleOpenDelay = delay; };
const nativeBackend = createICloudBackend(ICloudVault);
const samplePath = (path: string) => path.endsWith('Project.png') ? path.replace('Project.png', 'Renamed.png') : path;
export const notesBackend = {
  ...nativeBackend,
  async prepareArtifact(artifact: Parameters<NonNullable<typeof nativeBackend.prepareArtifact>>[0]) {
    if (!sampleFiles) return nativeBackend.prepareArtifact!(artifact);
    if (artifact.id === 'a'.repeat(64)) throw new Error('This attachment is not on this device yet. Give iCloud a moment, then try again.');
    const path = samplePath(artifact.path);
    const uri = FileSystem.documentDirectory + 'ArtifactPreview/' + path;
    return { uri, path, thumbnailUri: artifact.mediaType.startsWith('image/') ? uri : undefined };
  },
  async presentArtifact(artifact: Parameters<NonNullable<typeof nativeBackend.presentArtifact>>[0], action: 'preview' | 'export') {
    if (!sampleFiles) return nativeBackend.presentArtifact!(artifact, action);
    await new Promise(resolve => setTimeout(resolve, sampleOpenDelay));
    Alert.alert(`${action === 'preview' ? 'Open' : 'Share'} ${artifact.name}`, 'Sample action received. Native file presentation is disabled in this layout preview.');
  },
  async releaseArtifact(uri: string) { if (!sampleFiles) await nativeBackend.releaseArtifact?.(uri); },
  subscribe: (listener: Parameters<NonNullable<typeof nativeBackend.subscribe>>[0]) => sampleFiles ? () => {} : nativeBackend.subscribe!(listener),
};
export const navigationRef = createNavigationContainerRef<any>();
function Screen({ options }: { options: any }) {
  const navigation = useNavigation();
  React.useLayoutEffect(() => { navigation.setOptions(options); }, [navigation, options]);
  return null;
}
export const Stack = { Screen };
export const useLocalSearchParams = () => useRoute().params ?? {};
export const useRouter = () => ({ push: (target: any) => sampleFiles
  ? Alert.alert('Show in Notes', target.params?.file ?? '')
  : navigationRef.navigate('notes', target.params ?? {}), back: () => navigationRef.goBack() });
export const useEnvStore = (select: any) => select({ voiceMode: false });
export const ROOM_API_URL = 'http://127.0.0.1:4240';
