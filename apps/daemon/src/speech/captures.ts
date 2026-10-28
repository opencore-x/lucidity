import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  readdirSync,
  unlinkSync,
  existsSync,
  openSync,
  fsyncSync,
  closeSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { WorkAdmission } from '../updates/admission.js';
import {
  MAX_CAPTURE_BYTES,
  MAX_CAPTURE_SECONDS,
  VoiceCaptureInputSchema,
  VoiceCaptureReceiptSchema,
  type VoiceCaptureInput,
  type VoiceCaptureReceipt,
  type SpeechAudio,
  type SpeechTranscript,
} from '@lucidity/shared';

const StoredSchema = z.object({
  credentialId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  receipt: VoiceCaptureReceiptSchema,
});
type Stored = z.infer<typeof StoredSchema>;
type Options = {
  directory: string;
  admission?: WorkAdmission;
  transcribe: (
    audio: SpeechAudio,
    signal: AbortSignal,
  ) => Promise<SpeechTranscript>;
  act: (transcript: string, signal: AbortSignal) => Promise<string>;
  logger?: (message: string) => void;
};

/** Durable acceptance precedes the HTTP acknowledgement. Never repeat an action
 * whose outcome may have been committed before a crash or lost provider reply. */
export class VoiceCaptureService {
  private readonly records = new Map<string, Stored>();
  private readonly controller = new AbortController();
  private running = false;
  private faulted = false;
  private readonly unsubscribeResume?: () => void;
  constructor(private readonly opts: Options) {
    mkdirSync(opts.directory, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(opts.directory)) {
      if (!name.endsWith('.json')) continue;
      // Fail closed on a corrupt receipt. Ignoring it could replay an action.
      const record = StoredSchema.parse(
        JSON.parse(readFileSync(join(opts.directory, name), 'utf8')),
      );
      const key = this.key(record.credentialId, record.receipt.captureId);
      if (name !== `${key}.json`)
        throw new Error('Invalid voice capture receipt filename.');
      if (record.receipt.state === 'acting') {
        record.receipt = {
          ...record.receipt,
          state: 'uncertain',
          message:
            'The computer restarted during this action. Check Lucidity before recording it again.',
          updatedAt: new Date().toISOString(),
        };
        this.save(key, record);
      } else if (record.receipt.state === 'transcribing') {
        record.receipt.state = 'queued';
        this.save(key, record);
      }
      this.records.set(key, record);
      if (this.terminal(record.receipt)) this.removeAudio(key);
    }
    this.unsubscribeResume = opts.admission?.onResume(() => this.wake());
    // Remove incomplete writes left before acceptance, never accepted recordings.
    for (const name of readdirSync(opts.directory)) {
      if (
        name.endsWith('.tmp') ||
        (name.endsWith('.m4a') && !this.records.has(name.slice(0, -4)))
      )
        unlinkSync(join(opts.directory, name));
    }
  }
  private key(credentialId: string, captureId: string) {
    return `${z.uuid().parse(credentialId)}_${z.uuid().parse(captureId)}`;
  }
  private terminal(receipt: VoiceCaptureReceipt) {
    return ['done', 'failed', 'uncertain'].includes(receipt.state);
  }
  private atomic(path: string, bytes: string | Buffer) {
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, bytes, { mode: 0o600 });
    const fd = openSync(temporary, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
    const directory = openSync(this.opts.directory, 'r');
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  }
  private save(key: string, record: Stored) {
    this.atomic(
      join(this.opts.directory, `${key}.json`),
      JSON.stringify(record),
    );
  }
  private removeAudio(key: string) {
    const path = join(this.opts.directory, `${key}.m4a`);
    if (existsSync(path)) unlinkSync(path);
  }
  status(credentialId: string, captureId: string): VoiceCaptureReceipt | null {
    const receipt = this.records.get(
      this.key(credentialId, captureId),
    )?.receipt;
    return receipt ? { ...receipt } : null;
  }
  submit(credentialId: string, input: VoiceCaptureInput): VoiceCaptureReceipt {
    const parsed = VoiceCaptureInputSchema.parse(input);
    const key = this.key(credentialId, parsed.captureId);
    const bytes = Buffer.from(parsed.audio.base64, 'base64');
    if (
      !bytes.length ||
      bytes.length > MAX_CAPTURE_BYTES ||
      bytes.toString('base64') !== parsed.audio.base64
    )
      throw new Error('The recording is incomplete or larger than 2 MB.');
    const digest = createHash('sha256').update(bytes).digest('hex');
    const previous = this.records.get(key);
    if (previous) {
      if (previous.digest !== digest)
        throw new Error(
          'This capture ID already belongs to another recording.',
        );
      return { ...previous.receipt };
    }
    if (this.opts.admission?.accepting === false)
      throw new Error('Computer update in progress. Keep the recording and retry.');
    if (this.faulted)
      throw new Error(
        'Voice capture storage needs attention on your computer.',
      );
    if (this.controller.signal.aborted)
      throw new Error(
        'The computer is shutting down. Keep the recording and retry.',
      );
    if (
      [...this.records.values()].filter((r) => !this.terminal(r.receipt))
        .length >= 20
    )
      throw new Error(
        'The computer capture queue is full. Keep the recording and retry later.',
      );
    const record: Stored = {
      credentialId,
      digest,
      receipt: {
        captureId: parsed.captureId,
        state: 'queued',
        updatedAt: new Date().toISOString(),
      },
    };
    this.atomic(join(this.opts.directory, `${key}.m4a`), bytes);
    this.save(key, record);
    this.records.set(key, record);
    this.wake();
    return { ...record.receipt };
  }
  wake() {
    if (this.running || this.faulted || this.controller.signal.aborted || this.opts.admission?.accepting === false) return;
    this.running = true;
    // Defer so acceptance can reach the client before model loading starts.
    void Promise.resolve()
      .then(() => this.drain())
      .catch(() => {
        this.faulted = true;
        this.opts.logger?.(
          'Voice capture processing stopped because a receipt could not be saved.',
        );
      })
      .finally(() => {
        this.running = false;
        if (
          [...this.records.values()].some(
            (record) => record.receipt.state === 'queued',
          )
        )
          this.wake();
      });
  }
  private update(
    key: string,
    record: Stored,
    patch: Partial<VoiceCaptureReceipt>,
  ) {
    const next = {
      ...record,
      receipt: {
        ...record.receipt,
        ...patch,
        updatedAt: new Date().toISOString(),
      },
    };
    this.save(key, next);
    this.records.set(key, next);
    return next;
  }
  private async drain() {
    for (const [key, original] of this.records) {
      if (this.controller.signal.aborted || this.opts.admission?.accepting === false) return;
      if (original.receipt.state !== 'queued') continue;
      const execute = () => this.processCapture(key, original);
      if (this.opts.admission) await this.opts.admission.run(execute);
      else await execute();
    }
  }
  private async processCapture(key: string, original: Stored) {
    let record = original;
    let actionStarted = false;
    try {
      const signal = this.controller.signal;
      record = this.update(key, record, { state: 'transcribing' });
      const audio = readFileSync(join(this.opts.directory, `${key}.m4a`));
      const transcript = await this.opts.transcribe(
        { format: 'm4a', base64: audio.toString('base64') },
        signal,
      );
      signal.throwIfAborted();
      if (
        transcript.durationSeconds > MAX_CAPTURE_SECONDS ||
        !transcript.text.trim() ||
        transcript.text.length > 8000
      )
        throw new Error('Record a shorter instruction, up to two minutes.');
      record = this.update(key, record, {
        state: 'acting',
        transcript: transcript.text,
      });
      actionStarted = true;
      this.removeAudio(key);
      const result = await this.opts.act(transcript.text, signal);
      signal.throwIfAborted();
      record = this.update(key, record, {
        state: 'done',
        result: result.slice(0, 4000),
      });
    } catch {
      if (this.controller.signal.aborted && !actionStarted) {
        this.update(key, record, { state: 'queued' });
        return;
      }
      // An action may already have caused effects. Do not offer automatic retry.
      record = this.update(key, record, {
        state: actionStarted ? 'uncertain' : 'failed',
        message: actionStarted
          ? 'The action could not be confirmed. Check Lucidity before recording it again.'
          : 'The recording could not be processed. Check speech recognition on your computer.',
      });
    }
    if (this.terminal(record.receipt)) this.removeAudio(key);
  }
  stop() {
    this.unsubscribeResume?.();
    this.controller.abort();
  }
}
