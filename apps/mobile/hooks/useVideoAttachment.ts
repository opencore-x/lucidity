import * as React from 'react';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { uuidv7 } from 'uuidv7';
import NativeVideo from '@/modules/video-attachments';
import { MAX_IMAGES, type ComposerImage } from '@/lib/imageAttachments';
import { VIDEO_MAX_CLIPS } from '@lucidity/shared';
import { transferVideos } from '@/lib/videoUpload';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore } from '@/stores/computerDraftStore';

export function useVideoAttachment(
  draftKey: string,
  add: (images: ComposerImage[]) => void,
  images: ComposerImage[],
) {
  const [status, setStatus] = React.useState('');
  const operation = React.useRef<{
    id: string;
    cancelled: boolean;
    preparing: boolean;
  } | null>(null);
  const cancel = React.useCallback(() => {
    if (operation.current) {
      operation.current.cancelled = true;
      if (operation.current.preparing)
        NativeVideo?.cancel(operation.current.id);
    }
  }, []);
  React.useEffect(
    () => () => {
      cancel();
    },
    [cancel, draftKey],
  );

  async function pick(files: boolean) {
    if (operation.current) return;
    if (
      images.length >= MAX_IMAGES ||
      images.filter((image) => image.video).length >= VIDEO_MAX_CLIPS
    ) {
      Alert.alert(
        'Attachment limit',
        `Attach up to ${VIDEO_MAX_CLIPS} videos and ${MAX_IMAGES} attachments total.`,
      );
      return;
    }
    const client = getSharedRoomClient();
    const computerId = useComputerStore.getState().presence?.computer?.id;
    if (!NativeVideo) {
      Alert.alert(
        'Update Lucidity',
        'Video attachments need the latest native app build.',
      );
      return;
    }
    if (
      !client ||
      !computerId ||
      !client.availability('video-upload').canSend
    ) {
      Alert.alert(
        'Video attachments unavailable',
        'Connect to an updated computer with ffmpeg installed.',
      );
      return;
    }
    const op = { id: uuidv7(), cancelled: false, preparing: false };
    const account = useComputerDraftStore.getState().account;
    operation.current = op;
    let timer: ReturnType<typeof setInterval> | undefined;
    let preparedUri: string | undefined;
    try {
      let uri: string, name: string;
      if (files) {
        const DocumentPicker = await import('expo-document-picker');
        const result = await DocumentPicker.getDocumentAsync({
          type: 'video/*',
          copyToCacheDirectory: true,
        });
        if (result.canceled) return;
        uri = result.assets[0].uri;
        name = result.assets[0].name;
      } else {
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['videos'],
          videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
        });
        if (result.canceled) return;
        uri = result.assets[0].uri;
        name = result.assets[0].fileName ?? 'Video.mp4';
      }
      if (op.cancelled) return;
      op.preparing = true;
      setStatus('Preparing video…');
      timer = setInterval(() => {
        void Promise.resolve(NativeVideo!.progress(op.id))
          .then((progress) => {
            if (!op.cancelled && op.preparing && operation.current === op)
              setStatus(`Preparing video… ${Math.round(progress * 100)}%`);
          })
          .catch(() => {});
      }, 400);
      const prepared = await NativeVideo.prepare(uri, op.id);
      op.preparing = false;
      preparedUri = prepared.uri;
      if (op.cancelled || account !== useComputerDraftStore.getState().account)
        return;
      const dataBase64 = await FileSystem.readAsStringAsync(
        prepared.thumbnailUri,
        { encoding: FileSystem.EncodingType.Base64 },
      );
      if (
        op.cancelled ||
        account !== useComputerDraftStore.getState().account ||
        computerId !== useComputerStore.getState().presence?.computer?.id
      )
        return;
      add([
        {
          uri: prepared.thumbnailUri,
          mediaType: 'image/jpeg',
          dataBase64,
          video: {
            id: op.id,
            computerId,
            uri: prepared.uri,
            duration: prepared.duration,
            size: prepared.size,
            name:
              name
                .replace(/\.[^.]+$/, '')
                .replace(/[\\/\u0000-\u001f]/g, '-')
                .slice(0, 170) + '.mp4',
          },
        },
      ]);
      preparedUri = undefined;
    } catch (error) {
      if (!op.cancelled)
        Alert.alert(
          'Could not prepare video',
          error instanceof Error ? error.message : 'Try another clip.',
        );
    } finally {
      clearInterval(timer);
      if (preparedUri)
        void FileSystem.deleteAsync(
          preparedUri.slice(0, preparedUri.lastIndexOf('/')),
          { idempotent: true },
        ).catch(() => {});
      if (operation.current === op) {
        operation.current = null;
        setStatus('');
      }
    }
  }

  async function upload(images: ComposerImage[]) {
    if (operation.current) return false;
    const videos = images.flatMap((image) =>
      image.video ? [image.video] : [],
    );
    if (!videos.length) return true;
    const client = getSharedRoomClient();
    const account = useComputerDraftStore.getState().account;
    const op = { id: videos[0]!.id, cancelled: false, preparing: false };
    operation.current = op;
    const assertActive = () => {
      if (op.cancelled)
        throw new Error('Upload cancelled. The video remains in your draft.');
      if (
        !client ||
        videos.some(
          (video) =>
            video.computerId !==
            useComputerStore.getState().presence?.computer?.id,
        ) ||
        account !== useComputerDraftStore.getState().account
      )
        throw new Error(
          'The paired computer or account changed. Attach this video again.',
        );
    };
    try {
      assertActive();
      setStatus('Checking videos…');
      await transferVideos(videos, {
        request: (command) => client!.uploadVideo(command),
        assertActive,
        validate: async (video) => {
          const info = await FileSystem.getInfoAsync(video.uri);
          if (!info.exists || info.size !== video.size)
            throw new Error(
              'A local video is missing or changed. Attach it again.',
            );
        },
        read: (video, position, length) =>
          FileSystem.readAsStringAsync(video.uri, {
            encoding: FileSystem.EncodingType.Base64,
            position,
            length,
          }),
        progress: (index, total, fraction) =>
          setStatus(
            fraction === 1
              ? `Checking video ${index + 1} of ${total}…`
              : `Sending video ${index + 1} of ${total}… ${Math.round(fraction * 100)}%`,
          ),
      });
      return true;
    } catch (error) {
      if (!op.cancelled)
        Alert.alert(
          'Video not sent',
          `${error instanceof Error ? error.message : 'Upload failed.'} Your draft is kept. Tap Send to retry.`,
        );
      return false;
    } finally {
      if (operation.current === op) {
        operation.current = null;
        setStatus('');
      }
    }
  }
  return { status, busy: !!status, pick, upload, cancel };
}
