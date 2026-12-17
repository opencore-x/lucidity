import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { HarnessRequestSchema, HarnessResponseSchema } from '@lucidity/shared';
import { AttachmentPeers } from '../../daemon/src/attachments/peers.js';
import { PeerAttachments } from './peerAttachments.js';

const command = { attachmentId: uuidv7(), requestId: uuidv7(), offset: 0, length: 256 * 1024 };

test('a different computer cannot negotiate a peer', async () => {
  const peers = new AttachmentPeers('one');
  await assert.rejects(peers.answer(uuidv7(), 'two', 'offer'), /unavailable/);
  peers.close();
  await assert.rejects(peers.answer(uuidv7(), 'one', 'offer'), /unavailable/);
});

test('failed negotiation falls back and subsequent reads skip negotiation during cooldown', async t => {
  let calls = 0;
  const reader = new PeerAttachments({ async request() { calls++; throw Error('Unsupported'); } }, 'mac');
  t.after(() => reader.close());
  assert.equal(await reader.read(command), undefined);
  assert.equal(await reader.read(command), undefined);
  assert.ok(calls <= 1);
});

test('real ICE transfers concurrent chunks and accepts inline bytes when a peer expires',
  { skip: process.env.LUCIDITY_TEST_WEBRTC !== '1', timeout: 20000 }, async t => {
    const peers = new AttachmentPeers('mac');
    const bytes = randomBytes(2 * command.length);
    let offers = 0, transfers = 0;
    let inline = false;
    const reader = new PeerAttachments({ async request(input) {
      const req = HarnessRequestSchema.parse(input);
      if (req.kind === 'attachment-peer') {
        offers++;
        const answer = await peers.answer(req.id, req.computerId, req.offer);
        return HarnessResponseSchema.parse({ requestId: req.id, kind: req.kind, answer });
      }
      assert.equal(req.kind, 'attachment-read');
      assert.ok(req.peerId);
      const { attachmentId, offset, length } = req.command;
      const base64 = bytes.subarray(offset, offset + length).toString('base64');
      const direct = !inline && peers.send(req.peerId, req.id, base64);
      if (direct) transfers++;
      return HarnessResponseSchema.parse({ requestId: req.id, kind: req.kind, direct: direct || undefined,
        result: { offset, base64: direct ? '' : base64, eof: offset + length === bytes.length,
          attachment: { id: attachmentId, mediaType: 'image/png', name: 'test.png', size: bytes.length,
            origin: 'upload', sha256: createHash('sha256').update(bytes).digest('hex') } } });
    } }, 'mac');
    t.after(() => { reader.close(); peers.close(); });
    const parts = await Promise.all([reader.read(command), reader.read({ ...command, offset: command.length })]);
    assert.equal(offers, 1);
    assert.equal(transfers, 2);
    assert.deepEqual(Buffer.concat(parts.map(part => Buffer.from(part!.base64, 'base64'))), bytes);
    inline = true;
    const fallback = await reader.read(command);
    assert.equal(transfers, 2);
    assert.equal(fallback?.base64, bytes.subarray(0, command.length).toString('base64'));
  });
