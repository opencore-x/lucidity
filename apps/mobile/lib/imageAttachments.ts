import { Image as NativeImage } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import type { HarnessImage } from '@lucidity/shared';

/**
 * On-device image capture + downscale for Lucid attachments. Images can be uploaded
 * while composing or sent inline through the room, so they MUST be shrunk here
 * first: we resize the long edge to {@link MAX_DIM} (Anthropic's vision sweet spot)
 * and re-encode as JPEG, which lands a typical photo well under the wire cap the
 * daemon enforces. Nothing here touches the model — this just produces the
 * `{ mediaType, dataBase64 }` the room frame carries, plus a local `uri` for the
 * composer thumbnail and the sent-bubble echo.
 */

/** A picked, downscaled image ready to attach: `uri` drives the on-device thumbnail,
 *  `dataBase64` (+ `mediaType`) is the vision payload sent to the daemon. */
export interface ComposerImage {
  imageUpload?: { fileId: string };
  upload?: import('./videoTypes').ComposerFile;
  video?: import('./videoTypes').ComposerVideo;
  /** Documents use their own payload; image fields are unused and excluded from the wire. */
  file?: import('@lucidity/shared').HarnessFile;
  uri: string;
  /** Always `image/jpeg` after downscale — typed as the wire union so it flows straight to the room. */
  mediaType: HarnessImage['mediaType'];
  dataBase64: string;
}

/** Long-edge ceiling. 1568px is Anthropic's recommended max for vision — larger buys
 *  no accuracy and only bloats the base64 the room buffers for replay. */
const MAX_DIM = 1568;
/** JPEG quality for the downscaled attachment — a readable screenshot at a fraction of the bytes. */
const JPEG_QUALITY = 0.7;
/** Matches the daemon's per-turn cap (shared `HarnessImageSchema`), so the UI never lets you
 *  attach more than the wire will accept. */
export const MAX_IMAGES = 6;

/** Resize (long edge → {@link MAX_DIM}) and re-encode one image as JPEG, returning the base64
 *  payload + the rewritten local uri. Returns null if the manipulation fails (a corrupt pick,
 *  an unreadable uri) so a bad image is dropped rather than crashing the compose flow. */
export async function prepareImage(
  uri: string,
  width?: number,
  height?: number
): Promise<ComposerImage | null> {
  try {
    // Files providers do not supply pixel dimensions. Measure before resizing so their photos
    // respect the same payload bound as gallery images.
    if (!width || !height) {
      const size = await new Promise<{ width: number; height: number }>((resolve, reject) => {
        NativeImage.getSize(uri, (w, h) => resolve({ width: w, height: h }), reject);
      });
      width = size.width;
      height = size.height;
    }
    const longEdge = Math.max(width, height);
    // Only downscale when we know the source is bigger than the ceiling; an unknown or
    // already-small image is just re-encoded to JPEG (which still strips it down).
    const actions: ImageManipulator.Action[] =
      longEdge > MAX_DIM
        ? [{ resize: (width ?? 0) >= (height ?? 0) ? { width: MAX_DIM } : { height: MAX_DIM } }]
        : [];
    const result = await ImageManipulator.manipulateAsync(uri, actions, {
      compress: JPEG_QUALITY,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
    if (!result.base64) return null;
    return { uri: result.uri, mediaType: 'image/jpeg', dataBase64: result.base64 };
  } catch {
    return null;
  }
}

/** Pick up to `remaining` photos from the library (multi-select). Returns [] if permission is
 *  denied or the picker is cancelled. */
export async function pickFromLibrary(remaining: number): Promise<ComposerImage[]> {
  if (remaining <= 0) return [];
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return [];
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: remaining,
    quality: 1, // we do our own compression in prepareImage
  });
  if (res.canceled) return [];
  const prepared = await Promise.all(
    res.assets.slice(0, remaining).map((a) => prepareImage(a.uri, a.width, a.height))
  );
  return prepared.filter((x): x is ComposerImage => x !== null);
}

/** Take a photo with the camera. Returns [] if permission is denied or capture is cancelled. */
export async function takePhoto(): Promise<ComposerImage[]> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return [];
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  if (res.canceled || !res.assets[0]) return [];
  const img = await prepareImage(res.assets[0].uri, res.assets[0].width, res.assets[0].height);
  return img ? [img] : [];
}

/** True when the clipboard currently holds an image (drives whether the attach menu offers Paste). */
export async function hasClipboardImage(): Promise<boolean> {
  try {
    return await Clipboard.hasImageAsync();
  } catch {
    return false;
  }
}

/** Fire `onChange` whenever the clipboard changes while the app is foregrounded, so a declarative
 *  attach menu can add/drop its Paste item live. Returns an unsubscribe fn. iOS suppresses change
 *  events for copies made in *other* apps, so callers should also re-check on app-foreground. */
export function watchClipboardImage(onChange: () => void): () => void {
  const sub = Clipboard.addClipboardListener(onChange);
  return () => sub.remove();
}

/** Paste an image off the clipboard. `getImageAsync` returns a `data:` URI, which the manipulator
 *  can't read directly, so we strip the prefix, stage the bytes in a cache file, then downscale it
 *  the same way as a picked photo. Returns [] when there's no image or it can't be staged. */
export async function pasteImageFromClipboard(): Promise<ComposerImage[]> {
  try {
    const img = await Clipboard.getImageAsync({ format: 'png' });
    if (!img?.data) return [];
    const base64 = img.data.replace(/^data:image\/\w+;base64,/, '');
    const path = `${FileSystem.cacheDirectory ?? ''}lucid-paste-${base64.length}.png`;
    await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
    const prepared = await prepareImage(path, img.size?.width, img.size?.height);
    return prepared ? [prepared] : [];
  } catch {
    return [];
  }
}
