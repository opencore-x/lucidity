import * as React from 'react';
import { Alert } from 'react-native';
import type { VoiceModel } from '@/lib/voice/types';
import { DEFAULT_CATALOG, fetchCatalog } from '@/lib/voice/catalog';
import {
  installedIds,
  removeModel,
  startDownload,
  type DownloadController,
} from '@/lib/voice/modelStore';
import {
  installParakeet,
  isParakeetInstallError,
  isParakeetInstalled,
  removeParakeet,
} from '@/lib/voice/parakeetModel';
import { PARAKEET_MODEL_ID } from '@/lib/voice/stt';
import { useEnvStore } from '@/stores/envStore';

export interface VoiceModelsState {
  catalog: VoiceModel[];
  installed: Set<string>;
  /** id → 0..1 while a download is in flight. */
  progress: Record<string, number>;
  /** Selected engine: a model id, or null for the Apple on-device default. */
  selected: string | null;
  select: (id: string | null) => void;
  download: (model: VoiceModel) => void;
  cancel: (id: string) => void;
  canCancel: (id: string) => boolean;
  remove: (id: string) => Promise<void>;
}

/**
 * Drives the Settings STT-model picker (#295): the catalog, what's installed, live download
 * progress, and the current selection. Downloading makes a model available; selecting it is
 * a separate action. The native Parakeet installer does not expose cancellation.
 */
export function useVoiceModels(): VoiceModelsState {
  const [catalog, setCatalog] = React.useState<VoiceModel[]>(DEFAULT_CATALOG);
  const [installed, setInstalled] = React.useState<Set<string>>(() => new Set());
  const [progress, setProgress] = React.useState<Record<string, number>>({});
  const selected = useEnvStore((s) => s.sttModelId);
  const setSelected = useEnvStore((s) => s.setSttModelId);
  const controllers = React.useRef<Record<string, DownloadController>>({});

  React.useEffect(() => {
    let alive = true;
    void fetchCatalog().then((c) => alive && setCatalog(c));
    return () => {
      alive = false;
    };
  }, []);

  React.useEffect(() => {
    let alive = true;
    // Parakeet's bytes live in FluidAudio's own cache rather than `modelStore`'s directory, so its
    // install state is answered separately — see lib/voice/parakeetModel.ts.
    const fileBacked = catalog.map((m) => m.id).filter((id) => id !== PARAKEET_MODEL_ID);
    void Promise.all([installedIds(fileBacked), isParakeetInstalled()]).then(
      ([ids, parakeetReady]) => {
        if (!alive) return;
        const next = new Set(ids);
        if (parakeetReady) next.add(PARAKEET_MODEL_ID);
        setInstalled(next);
      }
    );
    return () => {
      alive = false;
    };
  }, [catalog]);

  const clearProgress = React.useCallback((id: string) => {
    setProgress((p) => {
      if (!(id in p)) return p;
      const next = { ...p };
      delete next[id];
      return next;
    });
  }, []);

  const download = React.useCallback(
    (model: VoiceModel) => {
      if (controllers.current[model.id]) return; // already downloading
      setProgress((p) => ({ ...p, [model.id]: 0 }));

      // Parakeet downloads itself: FluidAudio fetches and verifies the CoreML bundles, so there's
      // no URL for `startDownload` to pull and no cancel handle to hand back. Kick it off and let
      // its progress events drive the same UI.
      if (model.id === PARAKEET_MODEL_ID) {
        // Declared as a local function rather than calling `download` again, so the repair path
        // can recurse without a useCallback referencing itself (which the React Compiler rejects).
        const attempt = (): void => {
          installParakeet((f) => setProgress((p) => ({ ...p, [model.id]: f })))
            .then(() => setInstalled((s) => new Set(s).add(model.id)))
            .catch((e) => {
              // "Download failed" was wrong for the case that actually happens: the bytes arrive,
              // and CoreML then refuses to load them. Worse, it implied a retry — which could not
              // work, because FluidAudio skips any file already on disk. Say which half broke, and
              // only offer the repair when deleting the files can genuinely change the outcome.
              if (isParakeetInstallError(e) && e.repairable) {
                Alert.alert(
                  'Speech model is incomplete',
                  `${e.message}\n\nDelete it and download again?`,
                  [
                    { text: 'Not now', style: 'cancel' },
                    {
                      text: 'Delete & retry',
                      style: 'destructive',
                      onPress: () => {
                        void removeParakeet().then(() => {
                          setInstalled((s) => {
                            const next = new Set(s);
                            next.delete(model.id);
                            return next;
                          });
                          attempt();
                        });
                      },
                    },
                  ]
                );
                return;
              }
              if (isParakeetInstallError(e)) {
                Alert.alert("This device can't run the speech model", e.message);
                return;
              }
              Alert.alert('Download failed', e instanceof Error ? e.message : 'Download failed');
            })
            .finally(() => clearProgress(model.id));
        };
        attempt();
        return;
      }

      const ctrl = startDownload(model, (f) => setProgress((p) => ({ ...p, [model.id]: f })));
      controllers.current[model.id] = ctrl;
      ctrl.promise
        .then(() => setInstalled((s) => new Set(s).add(model.id)))
        .catch((e) => {
          const msg = e instanceof Error ? e.message : 'Download failed';
          if (!/cancel/i.test(msg)) Alert.alert('Download failed', msg);
        })
        .finally(() => {
          delete controllers.current[model.id];
          clearProgress(model.id);
        });
    },
    [clearProgress]
  );

  const cancel = React.useCallback(
    (id: string) => {
      void controllers.current[id]?.cancel();
      delete controllers.current[id];
      clearProgress(id);
    },
    [clearProgress]
  );

  const remove = React.useCallback(
    (id: string) => {
      const forget = id === PARAKEET_MODEL_ID ? removeParakeet() : removeModel(id);
      return forget.then(() => {
        setInstalled((s) => {
          const next = new Set(s);
          next.delete(id);
          return next;
        });
        // Check at completion: the user may have chosen another engine during deletion.
        if (useEnvStore.getState().sttModelId === id) setSelected(null);
      });
    },
    [setSelected]
  );

  const canCancel = (id: string) => id !== PARAKEET_MODEL_ID && progress[id] !== undefined;
  return {
    catalog,
    installed,
    progress,
    selected,
    select: setSelected,
    download,
    cancel,
    canCancel,
    remove,
  };
}
