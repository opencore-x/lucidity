import * as React from 'react';
import { Alert } from 'react-native';
import type { VoiceModel } from '@/lib/voice/types';
import { DEFAULT_CATALOG, fetchCatalog } from '@/lib/voice/catalog';
import { installedIds, removeModel, startDownload, type DownloadController } from '@/lib/voice/modelStore';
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
  remove: (id: string) => void;
}

/**
 * Drives the Settings STT-model picker (#295): the catalog, what's installed, live download
 * progress, and the current selection (persisted in the env store). Downloading a model just
 * makes it available — it becomes the active engine once selected AND on-device Whisper (#296)
 * is wired; until then selection is remembered and Apple stays live.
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
    void installedIds(catalog.map((m) => m.id)).then((s) => alive && setInstalled(s));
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
    [clearProgress],
  );

  const cancel = React.useCallback(
    (id: string) => {
      void controllers.current[id]?.cancel();
      delete controllers.current[id];
      clearProgress(id);
    },
    [clearProgress],
  );

  const remove = React.useCallback(
    (id: string) => {
      void removeModel(id).then(() => {
        setInstalled((s) => {
          const next = new Set(s);
          next.delete(id);
          return next;
        });
        if (selected === id) setSelected(null); // fall back to Apple
      });
    },
    [selected, setSelected],
  );

  return { catalog, installed, progress, selected, select: setSelected, download, cancel, remove };
}
