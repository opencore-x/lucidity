import * as React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as shared from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { DraftUploads } from '../lib/draftUploads';
import { transferFiles } from '../lib/fileUpload';
import { transferVideos } from '../lib/videoUpload';
import * as outbox from '../lib/outbox';
import type { ComposerImage } from '../lib/imageAttachments';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fixture() {
  let account = 'owner';
  const send = new AbortController();
  const alerts: string[] = [],
    calls: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const client = {
    availability: () => ({ canSend: true }),
    uploadFile: async (command: any) => {
      calls.push(command.action);
      if (command.action === 'start') await blocked;
      return {
        fileId: command.fileId,
        offset: command.action === 'start' ? 0 : 5,
        ready: command.action === 'finish',
      };
    },
  };
  const computerState = () => ({
    account,
    presence: { computer: { id: 'mac' } },
  });
  const draftState = () => ({ account });
  const computerStore = Object.assign((select: any) => select(computerState()), {
    getState: computerState,
  });
  const draftStore = Object.assign((select: any) => select(draftState()), {
    getState: draftState,
  });
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': {
      Alert: {
        alert: (_title: string, message: string) => alerts.push(message),
      },
    },
    'expo-image-picker': {},
    'expo-file-system/legacy': {
      EncodingType: { Base64: 'base64' },
      getInfoAsync: async () => ({
        exists: true,
        size: 5,
        md5: 'a'.repeat(32),
      }),
      readAsStringAsync: async () => 'aGVsbG8=',
    },
    uuidv7: { uuidv7 },
    '@lucidity/shared': shared,
    '@/modules/video-attachments': { default: null },
    '@/lib/imageAttachments': { MAX_IMAGES: 6 },
    '@/lib/attachmentPayload': {},
    '@/lib/documentValidation': {},
    '@/lib/draftUploads': { DraftUploads },
    '@/lib/imagePreupload': { prepareImagesForSend: async () => {} },
    '@/lib/roomClient': { getSharedRoomClient: () => client },
    '@/stores/computerStore': { useComputerStore: computerStore },
    '@/stores/computerDraftStore': { useComputerDraftStore: draftStore },
  };
  // The real transfer helper, against the same stubbed file system.
  const transfer = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../lib/outboxTransfer.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports: transfer,
      require: (name: string) =>
        ({
          'expo-file-system/legacy': modules['expo-file-system/legacy'],
          uuidv7: { uuidv7 },
          './fileUpload': { transferFiles },
          './videoUpload': { transferVideos },
          './outbox': outbox,
        })[name],
    }
  );
  modules['@/lib/outboxTransfer'] = transfer;
  modules['@/lib/outbox'] = outbox;
  const exports = {} as typeof import('./useVideoAttachment');
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('./useVideoAttachment.ts', import.meta.url), 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      exports,
      require: (name: string) => {
        assert.ok(name in modules, name);
        return modules[name];
      },
      setInterval,
      clearInterval,
      // Shared with the real modules above, so `instanceof Error` holds across the two.
      Error,
    }
  );
  const images: ComposerImage[] = [
    {
      uri: 'file://document.pdf',
      dataBase64: '',
      mediaType: 'image/jpeg',
      upload: {
        uri: 'file://document.pdf',
        fileId: uuidv7(),
        computerId: 'mac',
        name: 'document.pdf',
        mediaType: 'application/pdf',
        size: 5,
        md5: 'a'.repeat(32),
      },
    },
  ];
  let hook!: ReturnType<typeof exports.useVideoAttachment>, root!: ReactTestRenderer;
  function Probe() {
    hook = exports.useVideoAttachment('draft', () => {}, images);
    return null;
  }
  return {
    calls,
    alerts,
    release,
    hook: () => hook,
    upload: () => hook.upload(images, () => !send.signal.aborted),
    invalidateSend: () => send.abort(),
    mount: async () => {
      await act(async () => {
        root = create(React.createElement(React.StrictMode, null, React.createElement(Probe)));
      });
    },
    unmount: async () => {
      await act(async () => root.unmount());
    },
    changeAccount: () => {
      account = 'someone-else';
    },
  };
}

test('documents pre-upload on mount without locking the composer and Send waits for that upload', async () => {
  const f = fixture();
  await f.mount();
  assert.deepEqual(f.calls, ['start']);
  assert.equal(f.hook().busy, false);
  let sending!: ReturnType<typeof f.upload>;
  await act(async () => {
    sending = f.upload();
  });
  await act(async () => {
    f.release();
    assert.equal((await sending).state, 'ready');
  });
  assert.deepEqual(f.calls, ['start', 'chunk', 'finish']);
  assert.equal(f.alerts.length, 0);
  await f.unmount();
});

test('account changes cannot turn a late upload acknowledgement into an accepted send', async () => {
  const f = fixture();
  await f.mount();
  let sending!: ReturnType<typeof f.upload>;
  await act(async () => {
    sending = f.upload();
  });
  f.changeAccount();
  await act(async () => {
    f.release();
    const outcome = await sending;
    assert.equal(outcome.state, 'blocked');
    assert.match('note' in outcome ? outcome.note : '', /account changed/);
  });
  assert.deepEqual(f.calls, ['start']);
  assert.equal(f.alerts.length, 0);
  await f.unmount();
});

test('a draft change stops Send while the selected document finishes pre-upload', async () => {
  const f = fixture();
  await f.mount();
  let sending!: ReturnType<typeof f.upload>;
  await act(async () => {
    sending = f.upload();
  });
  assert.deepEqual(f.calls, ['start']);
  f.invalidateSend();
  await act(async () => {
    f.release();
    assert.equal((await sending).state, 'stopped');
  });
  assert.deepEqual(f.calls, ['start', 'chunk', 'finish']);
  assert.equal(f.alerts.length, 0);
  await f.unmount();
});
