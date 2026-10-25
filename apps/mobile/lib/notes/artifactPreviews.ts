import type { Artifact } from '@lucidity/shared';
import type { ArtifactPreview } from '../../modules/icloud-vault/src/ICloudVault.types';
import type { NotesBackend } from './types';

type Backend = Pick<NotesBackend, 'prepareArtifact' | 'releaseArtifact' | 'subscribe'>;

type Snapshot = { preview?: ArtifactPreview; loading: boolean; error?: string };
const pending: Snapshot = { loading: true };
const keyFor = ({ id, path, size }: Artifact) => JSON.stringify([id, path, size]);
type Entry = {
  artifact: Artifact;
  snapshot: Snapshot;
  listeners: Set<() => void>;
  generation: number;
  inFlight: boolean;
  expiry?: ReturnType<typeof setTimeout>;
};

// Keep native snapshots briefly while virtualized rows are offscreen. Limit retained
// file copies as well as their count; the vault allows attachments up to 100 MB each.
export function createArtifactPreviews(backend: Backend, unavailable: string) {
  const entries = new Map<string, Entry>();
  let unsubscribe: (() => void) | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const release = (preview?: ArtifactPreview) => {
    if (preview) void backend.releaseArtifact?.(preview.uri).catch(() => {});
  };
  const publish = (entry: Entry, snapshot: Snapshot) => {
    entry.snapshot = snapshot;
    entry.listeners.forEach(listener => listener());
  };
  const remove = (key: string, entry: Entry) => {
    entry.generation++;
    clearTimeout(entry.expiry);
    release(entry.snapshot.preview);
    entries.delete(key);
    if (!entries.size) {
      unsubscribe?.(); unsubscribe = undefined;
      clearTimeout(retryTimer);
    }
  };
  async function load(entry: Entry) {
    if (entry.inFlight || entry.snapshot.preview) return;
    entry.inFlight = true;
    const generation = ++entry.generation;
    publish(entry, pending);
    try {
      if (!backend.prepareArtifact) throw new Error(unavailable);
      const preview = await backend.prepareArtifact(entry.artifact);
      if (generation !== entry.generation) { release(preview); return; }
      publish(entry, { preview, loading: false });
    } catch (error) {
      if (generation === entry.generation) publish(entry, {
        loading: false, error: error instanceof Error ? error.message : 'Could not open this attachment. Try again.',
      });
    } finally {
      if (generation === entry.generation) entry.inFlight = false;
    }
  }
  function retryMissing() {
    for (const entry of entries.values()) if (entry.listeners.size) void load(entry);
  }
  function onChange(reason: 'files' | 'account') {
    if (reason === 'account') {
      for (const [key, entry] of entries) {
        if (!entry.listeners.size) { remove(key, entry); continue; }
        entry.generation++;
        entry.inFlight = false;
        release(entry.snapshot.preview);
        publish(entry, pending);
      }
    }
    clearTimeout(retryTimer);
    retryTimer = setTimeout(retryMissing, 400);
  }
  return {
    get(artifact: Artifact): Snapshot { return entries.get(keyFor(artifact))?.snapshot ?? pending; },
    retry(artifact: Artifact) {
      const entry = entries.get(keyFor(artifact));
      if (entry) void load(entry);
    },
    retryMissing,
    watch(artifact: Artifact, listener: () => void) {
      const key = keyFor(artifact);
      let entry = entries.get(key);
      if (!entry) {
        entry = { artifact, snapshot: pending, listeners: new Set(), generation: 0, inFlight: false };
        entries.set(key, entry);
      }
      const current = entry;
      clearTimeout(current.expiry);
      current.listeners.add(listener);
      if (!unsubscribe && backend.subscribe) unsubscribe = backend.subscribe(onChange);
      // A remount should preserve both a ready preview and a settled failure.
      if (current.snapshot === pending) void load(current);
      return () => {
        current.listeners.delete(listener);
        if (current.listeners.size) return;
        current.expiry = setTimeout(() => remove(key, current), 60_000);
        const idle = [...entries].filter(([, value]) => !value.listeners.size);
        let bytes = idle.reduce((sum, [, value]) => sum + value.artifact.size, 0);
        while (idle.length > 8 || bytes > 100 * 1024 * 1024) {
          const [oldKey, old] = idle.shift()!;
          bytes -= old.artifact.size;
          remove(oldKey, old);
        }
      };
    },
  };
}

const caches = new WeakMap<Backend, ReturnType<typeof createArtifactPreviews>>();
export function artifactPreviews(backend: Backend, unavailable: string) {
  let cache = caches.get(backend);
  if (!cache) { cache = createArtifactPreviews(backend, unavailable); caches.set(backend, cache); }
  return cache;
}
