import { uuidv7 } from 'uuidv7';
import type { AttachmentReadCommand, AttachmentReadResult } from '@lucidity/shared';
import { AttachmentPeer } from '@lucidity/shared/attachment-peer';
import { RoomRequestTimeoutError, type RoomClient } from '@lucidity/shared/room-client';

type Link = { id: string; peer: AttachmentPeer };
type Room = Pick<RoomClient, 'request'>;

/** One direct path per paired computer and authenticated connection. */
export class PeerAttachments {
  private link?: Link;
  private opening?: Promise<Link | undefined>;
  private retryAt = 0;
  private closed = false;

  constructor(private readonly room: Room, readonly computerId: string) {}

  private async negotiate(): Promise<Link | undefined> {
    const id = uuidv7();
    const { RTCPeerConnection } = await import('werift');
    if (this.closed || Date.now() < this.retryAt) return;
    const peer = new AttachmentPeer(RTCPeerConnection, () => {
      if (this.link?.id === id) this.link = undefined;
    });
    this.link = { id, peer };
    const offer = await peer.describe();
    if (this.closed || this.link?.id !== id) return;
    const response = await this.room.request({ id, kind: 'attachment-peer', computerId: this.computerId, offer });
    if (this.closed || this.link?.id !== id || response.kind !== 'attachment-peer') throw Error('No attachment peer');
    await peer.connect(response.answer);
    return this.link;
  }

  private connect() {
    if (this.closed || Date.now() < this.retryAt) return;
    if (this.link?.peer.ready) return this.link;
    if (!this.opening) {
      // Keep a failed ICE negotiation off the critical path on subsequent reads.
      let timer: NodeJS.Timeout;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('Peer timeout')), 2500);
      });
      this.opening = Promise.race([this.negotiate(), deadline]).catch(() => {
        this.retryAt = Date.now() + 60_000;
        this.link?.peer.close();
        return undefined;
      }).finally(() => { clearTimeout(timer); this.opening = undefined; });
    }
    return this.opening;
  }

  async read(command: AttachmentReadCommand): Promise<AttachmentReadResult | undefined> {
    const link = await this.connect();
    if (!link || this.closed) return;
    const id = uuidv7();
    const payload = link.peer.receive(id, command.length);
    if (!payload) return;
    try {
      const response = await this.room.request({ id, kind: 'attachment-read', command, peerId: link.id });
      if (this.closed || response.kind !== 'attachment-read') return;
      if (!response.direct) {
        // A busy daemon or an older relay can deliver this very same read inline.
        return response.result;
      }
      const bytes = await payload;
      if (bytes && !this.closed) return { ...response.result, base64: bytes.toString('base64') };
      // Lost data channel after the daemon acknowledged the read. Retry on the relay.
      this.retryAt = Date.now() + 60_000;
      link.peer.close();
    } catch (error) {
      // Only transport timeouts may be retried. Propagate ownership and deletion errors.
      if (!(error instanceof RoomRequestTimeoutError)) throw error;
      this.retryAt = Date.now() + 60_000;
      link.peer.close();
    } finally {
      link.peer.cancel(id);
    }
  }

  close() {
    this.closed = true;
    this.link?.peer.close();
  }
}
