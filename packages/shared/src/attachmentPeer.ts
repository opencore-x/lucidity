// Node-only subpath. Desktop and daemon load the WebRTC implementation on demand.
import { isIPv4 } from 'node:net';
import type { RTCPeerConnection, RTCDataChannel } from 'werift';

const FRAME = 32 * 1024;
const HEADER = 36; // ASCII room request UUID
const MAX_CHUNK = 1024 * 1024;
const IDLE = 60_000;

// Only exchange the ICE and DTLS fields for one fixed, negotiated data channel.
// Never accept remote ICE server configuration, hostnames, media, or extra transports.
export function dataDescription(sdp: string, type: 'offer' | 'answer') {
  const lines = sdp.split(/\r?\n/);
  const field = (prefix: string, pattern: RegExp) => {
    const values = lines.filter(line => line.startsWith(prefix));
    if (values.length !== 1 || !pattern.test(values[0]!.slice(prefix.length))) throw Error('Invalid peer description');
    return values[0]!;
  };
  const candidates: string[] = [];
  for (const line of lines) {
    const match = /^a=candidate:([\da-f]{1,32}) 1 udp (\d{1,10}) ([\d.]+) (\d{1,5}) typ (host|srflx)(?: |$)/i.exec(line);
    if (!match) continue;
    const [, foundation, priority, ip, port, kind] = match;
    if (!ip || !isIPv4(ip) || /^(0|127|169\.254)\./.test(ip) || Number(ip.split('.')[0]) >= 224 ||
        Number(port) < 1024 || Number(port) > 65535 || Number(priority) > 2147483647) continue;
    candidates.push(`a=candidate:${foundation} 1 udp ${priority} ${ip} ${port} typ ${kind}`);
    if (candidates.length === 12) break;
  }
  if (!candidates.length) throw Error('No usable attachment peer address');
  return [
    'v=0', 'o=- 1 0 IN IP4 0.0.0.0', 's=-', 't=0 0', 'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    ...candidates, 'a=end-of-candidates',
    field('a=ice-ufrag:', /^[a-z0-9+/]{4,256}$/i),
    field('a=ice-pwd:', /^[a-z0-9+/]{22,256}$/i),
    field('a=fingerprint:sha-256 ', /^(?:[a-f0-9]{2}:){31}[a-f0-9]{2}$/i),
    field('a=setup:', type === 'offer' ? /^actpass$/ : /^(active|passive)$/),
    'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:65536', '',
  ].join('\r\n');
}

export class AttachmentPeer {
  private readonly pc: RTCPeerConnection;
  private readonly channel: RTCDataChannel;
  private readonly idle: NodeJS.Timeout;
  private closed = false;
  private readonly reads = new Map<string, (part?: Buffer) => void>();

  constructor(Peer: typeof RTCPeerConnection, private readonly dispose: () => void) {
    const stun = process.env.LUCIDITY_ATTACHMENT_STUN;
    if (stun && !/^stun:[a-z0-9.-]+:[0-9]{1,5}$/i.test(stun)) throw Error('Invalid attachment STUN server');
    this.pc = new Peer({
      iceServers: stun ? [{ urls: stun }] : [], iceUseDefaultStunServer: false,
      iceStunGatherTimeout: 750, iceUseIpv6: false, iceUseTcp: false,
    });
    this.channel = this.pc.createDataChannel('attachments', { negotiated: true, id: 0, ordered: true });
    this.idle = setTimeout(() => this.close(), IDLE).unref();
    this.channel.stateChanged.subscribe(state => { if (state === 'closed') this.close(); });
    this.pc.connectionStateChange.subscribe(state => {
      if (state === 'failed' || state === 'closed') this.close();
    });
    this.channel.onMessage.subscribe(data => {
      if (!Buffer.isBuffer(data) || data.length <= HEADER || data.length > HEADER + FRAME) return;
      this.reads.get(data.toString('ascii', 0, HEADER))?.(data.subarray(HEADER));
    });
  }

  get ready() { return !this.closed && this.channel.readyState === 'open'; }

  async describe(offer?: string) {
    if (offer) await this.pc.setRemoteDescription({ type: 'offer', sdp: dataDescription(offer, 'offer') });
    await this.pc.setLocalDescription(offer ? await this.pc.createAnswer() : await this.pc.createOffer());
    return dataDescription(this.pc.localDescription!.sdp, offer ? 'answer' : 'offer');
  }

  async connect(answer: string) {
    await this.pc.setRemoteDescription({ type: 'answer', sdp: dataDescription(answer, 'answer') });
    if (!this.ready) await this.channel.stateChanged.asPromise(4000);
    if (!this.ready) throw Error('Attachment peer did not open');
  }

  send(id: string, bytes: Buffer) {
    if (!this.ready || id.length !== HEADER || !bytes.length || bytes.length > MAX_CHUNK ||
        this.channel.bufferedAmount > 2 * MAX_CHUNK) return false;
    this.idle.refresh();
    try {
      for (let i = 0; i < bytes.length; i += FRAME)
        this.channel.send(Buffer.concat([Buffer.from(id), bytes.subarray(i, i + FRAME)]));
      return true;
    } catch { this.close(); return false; }
  }

  // Register before the relay request. The binary frames may beat its response.
  receive(id: string, length: number) {
    if (!this.ready || this.reads.size >= 8 || length < 1 || length > MAX_CHUNK) return;
    this.idle.refresh();
    const bytes = Buffer.alloc(length);
    let offset = 0;
    const result = new Promise<Buffer | undefined>(resolve => {
      const timer = setTimeout(() => this.cancel(id), 8000);
      this.reads.set(id, part => {
        if (part && offset + part.length <= length) {
          part.copy(bytes, offset);
          offset += part.length;
          if (offset < length) return;
        }
        clearTimeout(timer);
        this.reads.delete(id);
        resolve(offset === length ? bytes : undefined);
      });
    });
    return result;
  }

  cancel(id: string) { this.reads.get(id)?.(); }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.idle);
    for (const finish of this.reads.values()) finish();
    this.dispose();
    void this.pc.close().catch(() => {});
  }
}
