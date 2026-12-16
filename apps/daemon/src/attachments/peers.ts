import { AttachmentPeer } from '@lucidity/shared/attachment-peer';

// Each room socket owns its peers. No inbound channel message can issue a read.
export class AttachmentPeers {
  private readonly peers = new Map<string, AttachmentPeer>();
  private closed = false;
  private recent: number[] = [];

  constructor(private readonly computerId: string) {}

  async answer(id: string, computerId: string, offer: string) {
    const now = Date.now();
    this.recent = this.recent.filter(time => now - time < 60_000);
    if (computerId !== this.computerId || this.closed || this.recent.length >= 12) throw Error('Peer unavailable');
    this.recent.push(now);
    const { RTCPeerConnection } = await import('werift');
    if (this.closed || this.peers.has(id) || this.peers.size >= 6) throw Error('Peer unavailable');
    const peer = new AttachmentPeer(RTCPeerConnection, () => this.peers.delete(id));
    this.peers.set(id, peer);
    try {
      return await peer.describe(offer);
    } catch (error) {
      peer.close();
      throw error;
    }
  }

  send(peerId: string, requestId: string, base64: string) {
    const peer = this.peers.get(peerId);
    return !!peer?.ready && peer.send(requestId, Buffer.from(base64, 'base64'));
  }

  close() {
    this.closed = true;
    for (const peer of this.peers.values()) peer.close();
  }
}
