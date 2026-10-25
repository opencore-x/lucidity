import { Alert } from 'react-native';
import NativeVideo from '@/modules/video-attachments';
export function playVideo(uri: string) {
  if (!NativeVideo) {
    Alert.alert(
      'Update Lucidity',
      'Video playback needs the latest native app build.',
    );
    return;
  }
  void NativeVideo.play(uri).catch(() =>
    Alert.alert('Video unavailable', 'The local clip could not be opened.'),
  );
}
