import { prepareImagesForSend } from '@/lib/imagePreupload';
import { attachmentKind } from '@/lib/attachmentPayload';
import * as React from 'react';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { uuidv7 } from 'uuidv7';
import NativeVideo from '@/modules/video-attachments';
import { MAX_IMAGES, prepareImage, type ComposerImage } from '@/lib/imageAttachments';
import { VIDEO_MAX_CLIPS, FILE_UPLOAD_MAX_BYTES, FileUploadMetadataSchema } from '@lucidity/shared';
import { validateDocumentInfo } from '@/lib/documentValidation';
import { transferVideos } from '@/lib/videoUpload';
import { transferFiles } from '@/lib/fileUpload';
import { DraftUploads } from '@/lib/draftUploads';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore } from '@/stores/computerDraftStore';

export function useVideoAttachment(
  draftKey: string,
  add: (images: ComposerImage[]) => void,
  images: ComposerImage[]
) {
  const [status, setStatus] = React.useState('');
  const [uploadStatus, setUploadStatus] = React.useState('');
  const account = useComputerDraftStore((state) => state.account);
  const computerId = useComputerStore((state) => state.presence?.computer?.id);
  const currentImages = React.useRef(images);
  React.useLayoutEffect(() => {
    currentImages.current = images;
  }, [images]);
  const sending = React.useRef(false);
  const uploads = React.useRef<DraftUploads<ComposerImage> | null>(null);
  const uploadOwners = React.useRef(new WeakMap<ComposerImage, string>());
  React.useEffect(() => {
    const draftUploads = new DraftUploads<ComposerImage>(
      (image) => {
        if (account && !uploadOwners.current.has(image)) uploadOwners.current.set(image, account);
        return image.upload?.fileId ?? image.video!.id;
      },
      async (image, check, progress) => {
        const client = getSharedRoomClient();
        const assertActive = () => {
          check();
          const state = useComputerStore.getState();
          if (
            !client ||
            client !== getSharedRoomClient() ||
            !account ||
            uploadOwners.current.get(image) !== account ||
            state.account !== account ||
            account !== useComputerDraftStore.getState().account ||
            computerId !== state.presence?.computer?.id ||
            (image.upload ?? image.video)?.computerId !== computerId
          )
            throw new Error('The paired computer or account changed. Attach these files again.');
        };
        assertActive();
        const file = image.upload;
        const video = image.video;
        if (file) {
          const availability = client!.availability('file-upload');
          if (!availability.canSend) throw new Error(availability.detail);
          await transferFiles([file], {
            assertActive,
            request: (command) => client!.uploadFile(command),
            validate: async (item) => {
              const info = await FileSystem.getInfoAsync(item.uri, {
                md5: true,
              });
              if (!info.exists || info.size !== item.size || info.md5 !== item.md5)
                throw new Error('A local file is missing or changed. Attach it again.');
            },
            read: (item, position, length) =>
              FileSystem.readAsStringAsync(item.uri, {
                encoding: FileSystem.EncodingType.Base64,
                position,
                length,
              }),
            progress: (_index, _total, fraction) =>
              progress(
                fraction === 1
                  ? `Checking ${file.name}…`
                  : `Uploading ${file.name}… ${Math.round(fraction * 100)}%`
              ),
          });
        } else if (video) {
          const availability = client!.availability('video-upload');
          if (!availability.canSend) throw new Error(availability.detail);
          await transferVideos([video], {
            assertActive,
            request: (command) => client!.uploadVideo(command),
            validate: async (item) => {
              const info = await FileSystem.getInfoAsync(item.uri);
              if (!info.exists || info.size !== item.size)
                throw new Error('A local video is missing or changed. Attach it again.');
            },
            read: (item, position, length) =>
              FileSystem.readAsStringAsync(item.uri, {
                encoding: FileSystem.EncodingType.Base64,
                position,
                length,
              }),
            progress: (_index, _total, fraction) =>
              progress(
                fraction === 1
                  ? `Checking ${video.name}…`
                  : `Uploading ${video.name}… ${Math.round(fraction * 100)}%`
              ),
          });
        }
        assertActive();
      },
      setUploadStatus
    );
    uploads.current = draftUploads;
    draftUploads.select(currentImages.current.filter((image) => image.upload || image.video));
    return () => {
      draftUploads.dispose();
      if (uploads.current === draftUploads) uploads.current = null;
    };
  }, [account, computerId, draftKey]);
  React.useEffect(() => {
    uploads.current?.select(images.filter((image) => image.upload || image.video));
  }, [images]);
  const operation = React.useRef<{
    id: string;
    cancelled: boolean;
    preparing: boolean;
  } | null>(null);
  const cancel = React.useCallback(() => {
    uploads.current?.cancel();
    if (operation.current) {
      operation.current.cancelled = true;
      if (operation.current.preparing) NativeVideo?.cancel(operation.current.id);
    }
  }, []);
  React.useEffect(
    () => () => {
      cancel();
    },
    [cancel, draftKey, account, computerId]
  );

  async function pick(source: 'gallery' | 'files', _code: boolean) {
    if (operation.current || images.length >= MAX_IMAGES) return;
    const client = getSharedRoomClient();
    const computerId = useComputerStore.getState().presence?.computer?.id;
    const account = useComputerDraftStore.getState().account;
    const op = { id: uuidv7(), cancelled: false, preparing: false };
    operation.current = op;
    setStatus(source === 'gallery' ? 'Opening gallery…' : 'Opening files…');
    let timer: ReturnType<typeof setInterval> | undefined;
    let preparedUri: string | undefined;
    const active = () => !op.cancelled && account === useComputerDraftStore.getState().account;
    const picked: ComposerImage[] = [];
    const errors: string[] = [];
    try {
      let assets: {
        uri: string;
        name: string;
        mime: string;
        width?: number;
        height?: number;
      }[];
      if (source === 'files') {
        const DocumentPicker = await import('expo-document-picker');
        const result = await DocumentPicker.getDocumentAsync({
          type: '*/*',
          multiple: true,
          copyToCacheDirectory: true,
        });
        if (result.canceled) return;
        assets = result.assets.map((asset) => ({
          uri: asset.uri,
          name: asset.name,
          mime: asset.mimeType ?? '',
        }));
      } else {
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images', 'videos'],
          allowsMultipleSelection: true,
          selectionLimit: MAX_IMAGES - images.length,
          videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
        });
        if (result.canceled) return;
        assets = result.assets.map((asset) => ({
          uri: asset.uri,
          name: asset.fileName ?? (asset.type === 'video' ? 'Video.mp4' : 'Photo.jpg'),
          mime: asset.mimeType ?? (asset.type === 'video' ? 'video/mp4' : 'image/jpeg'),
          width: asset.width,
          height: asset.height,
        }));
      }
      if (assets.length > MAX_IMAGES - images.length)
        errors.push(
          `Only the first ${MAX_IMAGES - images.length} items fit. Attach up to ${MAX_IMAGES} items per message.`
        );
      for (const asset of assets.slice(0, MAX_IMAGES - images.length)) {
        if (!active()) return;
        try {
          const kind = attachmentKind(asset.mime, asset.name);
          setStatus(`Preparing ${asset.name}…`);
          if (kind === 'image') {
            const image = await prepareImage(asset.uri, asset.width, asset.height);
            if (!image) throw new Error('This image could not be read.');
            picked.push(image);
          } else if (kind === 'file') {
            if (!computerId) throw new Error('Connect to your computer before attaching files.');
            const info = await FileSystem.getInfoAsync(asset.uri, {
              md5: true,
            });
            validateDocumentInfo(info, FILE_UPLOAD_MAX_BYTES);
            if (!info.exists || !info.md5)
              throw new Error('This file could not be read. Download it in Files and try again.');
            const upload = FileUploadMetadataSchema.parse({
              fileId: uuidv7(),
              name: asset.name.replace(/[\\/\u0000-\u001f]/g, '-').slice(0, 180),
              mediaType: asset.mime || 'application/octet-stream',
              size: info.size,
              md5: info.md5,
            });
            picked.push({
              uri: asset.uri,
              upload: { ...upload, uri: asset.uri, computerId },
              file: {
                name: upload.name,
                mediaType: upload.mediaType,
                dataBase64: '',
              },
              mediaType: 'image/jpeg',
              dataBase64: '',
            });
          } else {
            if (!NativeVideo)
              throw new Error('Video attachments need the latest native app build.');
            if (!client || !computerId || !client.availability('video-upload').canSend)
              throw new Error(
                'Connect to an updated computer with ffmpeg installed to attach videos.'
              );
            if ([...images, ...picked].filter((item) => item.video).length >= VIDEO_MAX_CLIPS)
              throw new Error(`Attach up to ${VIDEO_MAX_CLIPS} videos per message.`);
            op.id = uuidv7();
            op.preparing = true;
            timer = setInterval(() => {
              void Promise.resolve(NativeVideo!.progress(op.id))
                .then((progress) => {
                  if (active() && op.preparing && operation.current === op)
                    setStatus(`Preparing video… ${Math.round(progress * 100)}%`);
                })
                .catch(() => {});
            }, 400);
            const prepared = await NativeVideo.prepare(asset.uri, op.id);
            preparedUri = prepared.uri;
            op.preparing = false;
            const dataBase64 = await FileSystem.readAsStringAsync(prepared.thumbnailUri, {
              encoding: FileSystem.EncodingType.Base64,
            });
            if (!active() || computerId !== useComputerStore.getState().presence?.computer?.id)
              return;
            picked.push({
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
                  asset.name
                    .replace(/\.[^.]+$/, '')
                    .replace(/[\\/\u0000-\u001f]/g, '-')
                    .slice(0, 170) + '.mp4',
              },
            });
            preparedUri = undefined;
          }
        } catch (error) {
          errors.push(
            `${asset.name}: ${error instanceof Error ? error.message : 'Could not read this item.'}`
          );
        } finally {
          op.preparing = false;
          clearInterval(timer);
          if (preparedUri) {
            await FileSystem.deleteAsync(preparedUri.slice(0, preparedUri.lastIndexOf('/')), {
              idempotent: true,
            }).catch(() => {});
            preparedUri = undefined;
          }
        }
      }
      if (!active()) return;
      add(picked);
      if (errors.length) Alert.alert('Some attachments were not added', errors.join('\n\n'));
    } catch (error) {
      if (active())
        Alert.alert(
          'Could not open attachments',
          error instanceof Error ? error.message : 'Try again.'
        );
    } finally {
      if (operation.current === op) {
        operation.current = null;
        setStatus('');
      }
    }
  }

  async function upload(selected: ComposerImage[]) {
    const pending = uploads.current;
    if (!pending || operation.current || sending.current) return false;
    sending.current = true;
    const activeAccount = account, activeComputer = computerId;
    const assertScope = () => {
      if (!activeAccount || activeAccount !== useComputerDraftStore.getState().account ||
        activeAccount !== useComputerStore.getState().account || activeComputer !== useComputerStore.getState().presence?.computer?.id)
        throw new Error('The paired computer or account changed. Review your draft.');
    };
    try {
      assertScope();
      await prepareImagesForSend(selected);
      await pending.wait(selected.filter((image) => image.upload || image.video));
      assertScope();
      if (pending !== uploads.current || selected !== currentImages.current)
        throw new Error('The attachments changed. Review your draft and send again.');
      return true;
    } catch (error) {
      Alert.alert(
        'Attachments not sent',
        `${error instanceof Error ? error.message : 'Upload failed.'} Your draft is kept.`
      );
      return false;
    } finally {
      sending.current = false;
    }
  }
  return {
    status: status || uploadStatus,
    busy: !!status,
    pick,
    upload,
    cancel,
  };
}
