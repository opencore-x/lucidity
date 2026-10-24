import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

type Kind = 'parakeet' | 'kokoro';
type ModelState = {
  installed: boolean;
  busy: boolean;
  progress: number;
  error: string | null;
};
const empty = (): ModelState => ({
  installed: false,
  busy: false,
  progress: 0,
  error: null,
});
let state = {
  checked: false,
  revision: 0,
  parakeet: empty(),
  kokoro: empty(),
  kokoroFiles: null as Record<string, string> | null,
};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => state;
const emit = () => listeners.forEach((listener) => listener());
const native = async () => {
  const module = (await import('@/modules/parakeet-stt-android')).default;
  if (!module) throw new Error('Install an updated Android build to use on-device speech.');
  return module;
};
let checking: Promise<void> | null = null;
const cancelled = { parakeet: false, kokoro: false };

/** File checks never fetch. A restored setting cannot trigger a model download. */
export function refreshAndroidVoiceModels(): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve();
  if (checking) return checking;
  checking = (async () => {
    try {
      const module = await native();
      const [parakeet, files] = await Promise.all([
        module.isInstalled(),
        module.kokoroFiles().catch(() => null),
      ]);
      state = {
        ...state,
        checked: true,
        revision: state.revision + 1,
        parakeet: { ...state.parakeet, installed: parakeet },
        kokoro: { ...state.kokoro, installed: !!files },
        kokoroFiles:
          JSON.stringify(files) === JSON.stringify(state.kokoroFiles) ? state.kokoroFiles : files,
      };
    } catch {
      const error = 'Install an updated Android build to use on-device speech.';
      state = {
        ...state,
        checked: true,
        parakeet: { ...empty(), error },
        kokoro: { ...empty(), error },
        kokoroFiles: null,
      };
    }
    emit();
  })().finally(() => {
    checking = null;
  });
  return checking;
}
export function useAndroidVoiceModels() {
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    if (!state.checked) void refreshAndroidVoiceModels();
  }, []);
  return value;
}
function patch(kind: Kind, update: Partial<ModelState>) {
  state = { ...state, [kind]: { ...state[kind], ...update } };
  emit();
}
export async function installAndroidVoiceModel(kind: Kind): Promise<void> {
  if (state[kind].busy) return;
  cancelled[kind] = false;
  patch(kind, { busy: true, error: null, progress: 0 });
  let subscription: { remove(): void } | undefined;
  try {
    const module = await native();
    subscription = module.addListener(
      kind === 'kokoro' ? 'onKokoroDownloadProgress' : 'onDownloadProgress',
      ({ progress }) => patch(kind, { progress })
    );
    await (kind === 'kokoro' ? module.installKokoro() : module.install());
    await refreshAndroidVoiceModels();
  } catch (error) {
    patch(kind, {
      error: cancelled[kind]
        ? null
        : error instanceof Error
          ? error.message
          : 'Download failed. Please retry.',
    });
  } finally {
    subscription?.remove();
    patch(kind, { busy: false });
  }
}
export async function cancelAndroidVoiceDownload(kind: Kind): Promise<void> {
  cancelled[kind] = true;
  try {
    const module = await native();
    if (kind === 'kokoro') module.cancelKokoroInstall();
    else module.cancelInstall();
  } catch (error) {
    patch(kind, { error: String(error) });
  }
}
/** Call after switching back to the system engine, so active consumers release their handles. */
export async function removeAndroidVoiceModel(kind: Kind): Promise<void> {
  if (state[kind].busy) return;
  patch(kind, { busy: true, error: null, progress: -1 });
  try {
    const module = await native();
    await (kind === 'kokoro' ? module.removeKokoro() : module.remove());
    await refreshAndroidVoiceModels();
  } catch (error) {
    patch(kind, { error: String(error) });
  } finally {
    patch(kind, { busy: false });
  }
}
