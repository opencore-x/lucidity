import test from 'node:test';
import assert from 'node:assert/strict';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { takeQueuedDraft } from './queued-message-edit';

const messages: AskMessage[] = [
  {
    id: 'user',
    role: 'user',
    text: '  Pack for Goa\nBring sunscreen  ',
    images: [{ uri: 'photo.jpg' }],
  },
  {
    id: 'queued',
    role: 'lucid',
    text: '',
    state: 'queued',
    requestId: 'request',
  },
];

test('editing waits for cancellation and restores the exact prompt and photo', async () => {
  let accept!: () => void;
  const receipt = new Promise<void>((resolve) => {
    accept = resolve;
  });
  const calls: string[] = [];
  const editing = takeQueuedDraft({
    id: 'queued',
    messages,
    assertDraftAvailable: () => {
      calls.push('draft');
    },
    readImage: async (uri) => {
      calls.push(uri);
      return 'jpeg-bytes';
    },
    cancel: async (id) => {
      calls.push(id);
      await receipt;
    },
  });
  let restored = false;
  void editing.then(() => {
    restored = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['draft', 'photo.jpg', 'draft', 'queued']);
  assert.equal(restored, false);
  assert.equal(messages[1]?.state, 'queued');
  accept();
  assert.deepEqual(await editing, {
    text: messages[0]?.text,
    images: [
      { uri: 'photo.jpg', mediaType: 'image/jpeg', dataBase64: 'jpeg-bytes' },
    ],
  });
});

test('a failed cancellation never restores a duplicate draft', async () => {
  await assert.rejects(
    takeQueuedDraft({
      id: 'queued',
      messages,
      assertDraftAvailable: () => {},
      readImage: async () => 'jpeg',
      cancel: async () => {
        throw new Error('The turn has already started');
      },
    }),
    /already started/,
  );
});

test('editing retains video metadata and checks the clip before cancelling', async () => {
  const video = {
    id: 'video-id',
    computerId: 'computer',
    uri: 'clip.mp4',
    name: 'clip.mp4',
    size: 100,
    duration: 2,
  };
  const withVideo: AskMessage[] = [
    { ...messages[0]!, images: [{ uri: 'thumbnail.jpg', video }] },
    { ...messages[1]!, separateTurn: 'video' },
  ];
  let cancelled = false;
  const options = {
    id: 'queued',
    messages: withVideo,
    assertDraftAvailable: () => {},
    readImage: async () => 'jpeg',
    cancel: async () => {
      cancelled = true;
    },
  };
  await assert.rejects(
    takeQueuedDraft({
      ...options,
      validateVideo: async () => {
        throw new Error('Video is missing');
      },
    }),
    /Video is missing/,
  );
  assert.equal(cancelled, false);
  const draft = await takeQueuedDraft({
    ...options,
    validateVideo: async (value) => {
      assert.deepEqual(value, video);
    },
  });
  assert.equal(cancelled, true);
  assert.deepEqual(draft.images[0]?.video, video);
});

test('unreadable attachments leave the message queued', async () => {
  let cancelled = false;
  await assert.rejects(
    takeQueuedDraft({
      id: 'queued',
      messages,
      assertDraftAvailable: () => {},
      readImage: async () => '',
      cancel: async () => {
        cancelled = true;
      },
    }),
    /photo is no longer available/,
  );
  assert.equal(cancelled, false);
});

test('a draft arriving during photo recovery prevents cancellation', async () => {
  let occupied = false;
  let cancelled = false;
  await assert.rejects(
    takeQueuedDraft({
      id: 'queued',
      messages,
      assertDraftAvailable: () => {
        if (occupied) throw new Error('Keep the newer draft');
      },
      readImage: async () => {
        occupied = true;
        return 'jpeg';
      },
      cancel: async () => {
        cancelled = true;
      },
    }),
    /Keep the newer draft/,
  );
  assert.equal(cancelled, false);
});

test('sending, started, observed and unpaired turns cannot be edited', async () => {
  for (const turn of [
    { ...messages[1]!, state: 'sending' as const },
    { ...messages[1]!, state: 'streaming' as const },
    { ...messages[1]!, observed: true },
  ]) {
    await assert.rejects(
      takeQueuedDraft({
        id: 'queued',
        messages: [messages[0]!, turn],
        assertDraftAvailable: () => {},
        readImage: async () => {
          assert.fail('must not read photos');
        },
        cancel: async () => {
          assert.fail('must not cancel');
        },
      }),
      /no longer queued/,
    );
  }
  await assert.rejects(
    takeQueuedDraft({
      id: 'queued',
      messages: [messages[1]!],
      assertDraftAvailable: () => {},
      readImage: async () => '',
      cancel: async () => {
        assert.fail('must not cancel');
      },
    }),
    /no longer queued/,
  );
});

test('editing a document restores its bytes and MIME type before withdrawing the queued turn', async () => {
  const file = { name: 'Report.pdf', mediaType: 'application/pdf' };
  const withFile = [{ ...messages[0]!, images: [{ uri: 'report.pdf', file }] }, messages[1]!];
  let cancelled = false;
  const options = {
    id: 'queued', messages: withFile, assertDraftAvailable: () => {},
    readImage: async () => 'cGRm', cancel: async () => { cancelled = true; },
  };
  await assert.rejects(takeQueuedDraft({ ...options, validateFile: async () => { throw new Error('File missing'); } }), /File missing/);
  assert.equal(cancelled, false);
  const draft = await takeQueuedDraft(options);
  assert.equal(cancelled, true);
  assert.deepEqual(draft.images[0]?.file, { ...file, dataBase64: 'cGRm' });
  assert.equal(draft.images[0]?.dataBase64, '');
});

test('editing an uploaded document retains its resumable reference without reading the whole file', async () => {
  const file = { name: 'Report.pdf', mediaType: 'application/pdf' };
  const upload = { ...file, fileId: '01900000-0000-7000-8000-000000000088', computerId: 'mac',
    uri: 'report.pdf', size: 20_000_000, md5: 'a'.repeat(32) };
  let cancelled = false, checked = false;
  const draft = await takeQueuedDraft({ id: 'queued',
    messages: [{ ...messages[0]!, images: [{ uri: upload.uri, file, upload }] }, messages[1]!],
    assertDraftAvailable() {},
    readImage: async () => assert.fail('must not read a whole uploaded document'),
    validateFile: async (uri, uploaded) => { assert.equal(uri, upload.uri); assert.equal(uploaded, true); checked = true; },
    cancel: async () => { assert.equal(checked, true); cancelled = true; },
  });
  assert.equal(cancelled, true);
  assert.deepEqual(draft.images[0]?.upload, upload);
  assert.equal(draft.images[0]?.file?.dataBase64, '');
});
