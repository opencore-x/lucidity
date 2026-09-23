import { uuidv7 } from 'uuidv7';
import {
  VoiceCaptureReceiptSchema,
  type VoiceCaptureReceipt,
} from '@lucidity/shared';
import { createError } from '../lib/errors.js';
import type { RoomRegistry } from './registry.js';

type Pending = {
  captureId: string;
  resolve: (receipt: VoiceCaptureReceipt | null) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** Short HTTP acknowledgement/status bridge. Audio and receipts live on the
 * computer; this map only correlates an authenticated daemon's immediate reply. */
export class CaptureBridge {
  private pending = new Map<string, Pending>();
  constructor(
    private readonly registry: RoomRegistry,
    private readonly timeoutMs = 8000,
  ) {}
  async request(
    userId: string,
    computerId: string,
    phoneDeviceId: string,
    request: {
      kind: 'voice-capture' | 'voice-capture-status';
      credentialId: string;
      captureId: string;
      audio?: { format: 'm4a'; base64: string };
    },
  ): Promise<VoiceCaptureReceipt | null> {
    const daemon = this.registry.peer(userId, 'daemon');
    if (!daemon)
      throw createError(
        'COMPUTER_OFFLINE',
        'Your computer is offline. The recording stays on your Watch.',
        503,
      );
    if (this.registry.device(userId, 'daemon') !== computerId)
      throw createError(
        'COMPUTER_CHANGED',
        'Open Lucidity on your iPhone to reconnect your Watch to this computer.',
        409,
      );
    if (
      request.kind === 'voice-capture' &&
      this.registry.peer(userId, 'phone') &&
      this.registry.device(userId, 'phone') !== phoneDeviceId
    )
      throw createError(
        'OTHER_DEVICE',
        'Another device controls Lucid. Choose Use here on your paired iPhone, then retry.',
        409,
      );
    const prefix = `${userId}:`;
    if (
      this.pending.size >= 128 ||
      [...this.pending.keys()].filter((key) => key.startsWith(prefix)).length >=
        2
    )
      throw createError(
        'CAPTURE_BUSY',
        'Please wait before sending another recording.',
        429,
      );
    const id = uuidv7();
    const key = prefix + id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(key);
        reject(
          createError(
            'CAPTURE_UNCONFIRMED',
            'Delivery could not be confirmed. Retry this same recording.',
            503,
          ),
        );
      }, this.timeoutMs);
      this.pending.set(key, {
        resolve,
        reject,
        timer,
        captureId: request.captureId,
      });
      try {
        daemon.send(JSON.stringify({ ...request, id }));
      } catch {
        clearTimeout(timer);
        this.pending.delete(key);
        reject(
          createError(
            'COMPUTER_OFFLINE',
            'Your computer is offline. The recording stays on your Watch.',
            503,
          ),
        );
      }
    });
  }
  receive(userId: string, data: string | ArrayBuffer | Uint8Array): boolean {
    if (typeof data !== 'string' || data.length > 32_768) return false;
    let frame: {
      requestId?: string;
      kind?: string;
      type?: string;
      receipt?: unknown;
      message?: string;
    };
    try {
      frame = JSON.parse(data);
    } catch {
      return false;
    }
    if (!frame || typeof frame.requestId !== 'string') return false;
    const key = `${userId}:${frame.requestId}`;
    const pending = this.pending.get(key);
    if (!pending) return false;
    if (frame.kind === 'voice-capture') {
      const parsed = VoiceCaptureReceiptSchema.nullable().safeParse(
        frame.receipt,
      );
      if (
        !parsed.success ||
        (parsed.data && parsed.data.captureId !== pending.captureId)
      )
        return true;
      clearTimeout(pending.timer);
      this.pending.delete(key);
      pending.resolve(parsed.data);
    } else if (frame.type === 'error') {
      clearTimeout(pending.timer);
      this.pending.delete(key);
      pending.reject(
        createError(
          'CAPTURE_REJECTED',
          'The computer could not accept this capture. Check speech recognition and your AI connection in computer settings.',
          422,
        ),
      );
    }
    return true;
  }
}
