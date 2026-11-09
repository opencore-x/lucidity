import { useSyncExternalStore } from 'react';
import type { FileContent } from '../src/protocol';
import { api } from './api';
import { fileReads } from './fileResources';
import { languageFor, monaco } from './monaco';
export interface BufferRecord {
  key: string;
  workspaceId: string;
  path: string;
  text: string;
  savedText: string;
  version: string;
  conflict?: FileContent | null;
  saving?: boolean;
  model?: monaco.editor.ITextModel;
  view?: monaco.editor.ICodeEditorViewState | null;
}
const records = new Map<string, BufferRecord>();
const listeners = new Set<() => void>();
let revision = 0;
let failure: (message: string) => void = () => {};
const notify = () => {
  revision++;
  listeners.forEach((fn) => fn());
};
let database: IDBDatabase;
const writes = new Map<string, ReturnType<typeof setTimeout>>();
export const bufferKey = (workspaceId: string, file: string) =>
  `${workspaceId}:${file}`;
function writeRecords(values: BufferRecord[]): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!database) {
      reject(new Error('Draft storage is unavailable.'));
      return;
    }
    const tx = database.transaction('buffers', 'readwrite');
    for (const buffer of values) {
      const { model: _model, view: _view, saving: _saving, ...record } = buffer;
      tx.objectStore('buffers').put(record);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () =>
      reject(tx.error || new Error('Draft write was interrupted.'));
  });
}
function persist(buffer: BufferRecord) {
  clearTimeout(writes.get(buffer.key));
  writes.set(
    buffer.key,
    setTimeout(() => {
      writes.delete(buffer.key);
      void writeRecords([buffer]).catch(() =>
        failure(
          'Draft recovery could not be updated. Save your edited files before closing the app.',
        ),
      );
    }, 120),
  );
}
export async function flushBuffers() {
  for (const timer of writes.values()) clearTimeout(timer);
  writes.clear();
  if (!records.size) return;
  await writeRecords([...records.values()]);
}
/** Explicit legacy import copies unsaved drafts; both original records and any
 * newer destination drafts survive. A failed IndexedDB transaction changes none. */
export async function copyWorkspaceDrafts(sourceId: string, workspaceId: string) {
  const copies: BufferRecord[] = []; let conflicts = 0;
  for (const source of records.values()) {
    if (source.workspaceId !== sourceId || source.text === source.savedText) continue;
    const key = bufferKey(workspaceId, source.path), existing = records.get(key);
    if (existing) { if (existing.text !== source.text) conflicts++; continue; }
    const { model: _model, view: _view, saving: _saving, ...record } = source;
    copies.push({ ...record, key, workspaceId });
  }
  if (copies.length) {
    await writeRecords(copies);
    for (const copy of copies) records.set(copy.key, copy);
    notify();
  }
  return { copied: copies.length, conflicts };
}
export async function initializeBuffers(onFailure: (message: string) => void) {
  failure = onFailure;
  if (database) return;
  database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('lucidity-code-drafts', 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore('buffers', { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const recovered = await new Promise<BufferRecord[]>((resolve, reject) => {
    const request = database
      .transaction('buffers')
      .objectStore('buffers')
      .getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  recovered.forEach((buffer) => records.set(buffer.key, buffer));
  notify();
}
export function useBuffers() {
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => revision,
  );
  return [...records.values()];
}
export function getBuffer(key: string) {
  return records.get(key);
}
export function focusedBuffer() {
  const model = monaco.editor
    .getEditors()
    .find((editor) => editor.hasTextFocus())
    ?.getModel();
  return model
    ? [...records.values()].find((buffer) => buffer.model === model)
    : undefined;
}
export const dirty = (buffer: BufferRecord) => buffer.text !== buffer.savedText;
export function modelFor(buffer: BufferRecord) {
  if (!buffer.model) {
    buffer.model = monaco.editor.createModel(
      buffer.text,
      languageFor(buffer.path),
      monaco.Uri.from({
        scheme: 'file',
        path: `/${buffer.workspaceId}/${buffer.path}`,
      }),
    );
    buffer.model.onDidChangeContent(() => {
      buffer.text = buffer.model!.getValue();
      persist(buffer);
      notify();
    });
  }
  return buffer.model;
}
export async function openBuffer(workspaceId: string, file: string) {
  const key = bufferKey(workspaceId, file);
  const disk = await readDisk(workspaceId, file);
  let buffer = records.get(key);
  if (buffer) reconcile(buffer, disk);
  else {
    buffer = {
      key,
      workspaceId,
      path: file,
      text: disk.text,
      savedText: disk.text,
      version: disk.version,
    };
    records.set(key, buffer);
  }
  modelFor(buffer);
  persist(buffer);
  notify();
  return buffer;
}
function readDisk(workspaceId: string, path: string) {
  // Coalesce overlapping opens and refreshes; every later read revalidates on disk.
  return fileReads.load(bufferKey(workspaceId, path), () => api.request('read', { workspaceId, path }));
}
function reconcile(buffer: BufferRecord, disk: FileContent) {
  if (buffer.version === disk.version) {
    if (buffer.conflict !== undefined) {
      delete buffer.conflict;
      notify();
    }
    return;
  }
  if (dirty(buffer)) buffer.conflict = disk;
  else {
    buffer.version = disk.version;
    buffer.savedText = disk.text;
    buffer.text = disk.text;
    buffer.model?.setValue(disk.text);
    delete buffer.conflict;
  }
  persist(buffer);
  notify();
}
export async function refreshBuffers(workspaceId: string, paths?: ReadonlySet<string>) {
  await Promise.allSettled(
    [...records.values()]
      .filter((b) => b.workspaceId === workspaceId && !b.saving && (!paths || paths.has(b.path)))
      .map(async (buffer) => {
        try {
          reconcile(
            buffer,
            await readDisk(workspaceId, buffer.path),
          );
        } catch {
          /* A failed read must not discard a recovered or unsaved buffer. Save reports the exact failure. */
        }
      }),
  );
}
export async function saveBuffer(key: string, useDraft = false) {
  const buffer = records.get(key);
  if (!buffer || buffer.saving) return;
  if (useDraft && buffer.conflict) buffer.version = buffer.conflict.version;
  const text = buffer.text;
  buffer.saving = true;
  notify();
  try {
    const result = await api.request('save', {
      workspaceId: buffer.workspaceId,
      path: buffer.path,
      text,
      version: buffer.version,
    });
    if (result.ok) {
      buffer.savedText = text;
      buffer.version = result.file.version;
      delete buffer.conflict;
    } else buffer.conflict = result.disk;
    persist(buffer);
  } finally {
    buffer.saving = false;
    notify();
  }
}
export function useDisk(key: string) {
  const buffer = records.get(key);
  if (!buffer?.conflict) return;
  buffer.text = buffer.savedText = buffer.conflict.text;
  buffer.version = buffer.conflict.version;
  buffer.model?.setValue(buffer.text);
  delete buffer.conflict;
  persist(buffer);
  notify();
}
export function closeBuffer(key: string) {
  const buffer = records.get(key);
  if (!buffer) return;
  // Dirty buffers remain recoverable; closing a tab is never a destructive discard.
  buffer.model?.dispose();
  buffer.model = undefined;
  if (!dirty(buffer)) {
    records.delete(key);
    clearTimeout(writes.get(key));
    database
      .transaction('buffers', 'readwrite')
      .objectStore('buffers')
      .delete(key);
  }
  notify();
}
