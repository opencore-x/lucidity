import { Alert } from 'react-native';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import type { AttachmentEcho } from './videoTypes';

export async function openAttachment(attachment: AttachmentEcho) {
  try {
    if (!(await FileSystem.getInfoAsync(attachment.uri)).exists)
      throw new Error('The local copy is no longer available. Attach the file again to open it.');
    await Sharing.shareAsync(attachment.uri, { mimeType: attachment.file?.mediaType });
  } catch (error) {
    Alert.alert(
      'File unavailable',
      error instanceof Error ? error.message : 'The file could not be opened.'
    );
  }
}
