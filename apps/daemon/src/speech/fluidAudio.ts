import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants } from 'node:fs';
import { homedir, release } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPEECH_REQUEST_TIMEOUT_MS, type SpeechModel } from '@lucidity/shared';
import type { SpeechEngine } from './types.js';

const models = [
  {
    id: 'parakeet-tdt-0.6b-v2',
    label: 'Parakeet · English',
    description: 'Local transcription for English recordings.',
  },
  {
    id: 'parakeet-tdt-0.6b-v3',
    label: 'Parakeet · Multilingual',
    description:
      'Local transcription in 25 European languages, including English.',
  },
] satisfies SpeechModel[];
const variants: Record<string, string> = {
  'parakeet-tdt-0.6b-v2': 'v2',
  'parakeet-tdt-0.6b-v3': 'v3',
};

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function defaultHelper(): string {
  const packaged = fileURLToPath(
    new URL('../assets/speech/lucidity-speech', import.meta.url),
  );
  return executable(packaged)
    ? packaged
    : fileURLToPath(
        new URL('../../assets/speech/lucidity-speech', import.meta.url),
      );
}

/** Lazy, reusable native process. Model download/loading happens only after an audio request. */
export class FluidAudioEngine implements SpeechEngine {
  readonly models = models;
  private child?: ChildProcessWithoutNullStreams;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private pending?: { reject: (error: Error) => void };

  constructor(
    private readonly options: {
      helperPath?: string;
      modelRoot?: string;
      timeoutMs?: number;
      idleMs?: number;
    } = {},
  ) {}

  availability(): { available: boolean; reason?: string } {
    if (
      process.platform !== 'darwin' ||
      process.arch !== 'arm64' ||
      Number(release().split('.')[0]) < 23
    ) {
      return {
        available: false,
        reason:
          'Parakeet requires an Apple Silicon Mac with macOS 14 or later.',
      };
    }
    if (!executable(this.options.helperPath ?? defaultHelper())) {
      return {
        available: false,
        reason:
          'Install the speech helper on this computer to transcribe recordings.',
      };
    }
    return { available: true };
  }

  async transcribe(
    input: Parameters<SpeechEngine['transcribe']>[0],
  ): ReturnType<SpeechEngine['transcribe']> {
    input.signal?.throwIfAborted();
    const variant = variants[input.modelId];
    if (!variant) throw new Error('Unknown Parakeet model.');
    if (this.pending) throw new Error('Speech recognition is busy.');
    const status = this.availability();
    if (!status.available) throw new Error(status.reason);
    clearTimeout(this.idleTimer);
    const child =
      this.child ??
      spawn(this.options.helperPath ?? defaultHelper(), [], { stdio: 'pipe' });
    if (!this.child) {
      this.child = child;
      child.stdout.setEncoding('utf8');
      // Drain native diagnostics without sending computer paths or model logs to clients.
      child.stderr.resume();
      child.on('error', () =>
        this.failChild(
          child,
          'Could not start speech recognition on your computer.',
        ),
      );
      child.on('exit', () =>
        this.failChild(
          child,
          'Speech recognition stopped. Keep the recording and retry.',
        ),
      );
      child.stdin.on('error', () =>
        this.failChild(
          child,
          'Could not send the recording to speech recognition.',
        ),
      );
    }
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      let buffer = '';
      let settled = false;
      const finish = (
        error?: Error,
        result?: { text: string; durationSeconds: number },
      ) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        input.signal?.removeEventListener('abort', abort);
        child.stdout.off('data', onData);
        this.pending = undefined;
        if (error) reject(error);
        else resolve(result!);
        this.idleTimer = setTimeout(
          () => this.stopChild(child),
          this.options.idleMs ?? 120_000,
        );
        this.idleTimer.unref();
      };
      const fail = (error: Error) => {
        finish(error);
        this.stopChild(child);
      };
      const abort = () =>
        fail(new DOMException('Transcription cancelled.', 'AbortError'));
      const onData = (chunk: string) => {
        buffer += chunk;
        if (buffer.length > 256_000) {
          fail(new Error('Speech recognition returned too much data.'));
          return;
        }
        const newline = buffer.indexOf('\n');
        if (newline < 0) return;
        try {
          const reply = JSON.parse(buffer.slice(0, newline)) as Record<
            string,
            unknown
          >;
          if (reply.id !== id) throw new Error('Unexpected speech response.');
          if (typeof reply.error === 'string') {
            finish(new Error(reply.error));
            return;
          }
          if (
            typeof reply.text !== 'string' ||
            typeof reply.durationSeconds !== 'number'
          )
            throw new Error('Invalid speech response.');
          finish(undefined, {
            text: reply.text,
            durationSeconds: reply.durationSeconds,
          });
        } catch {
          fail(new Error('Could not read the speech recognition result.'));
        }
      };
      const timer = setTimeout(
        () =>
          fail(
            new Error(
              'Speech recognition timed out. Check the model download on your computer and retry.',
            ),
          ),
        this.options.timeoutMs ?? SPEECH_REQUEST_TIMEOUT_MS - 5000,
      );
      this.pending = { reject: (error) => finish(error) };
      child.stdout.on('data', onData);
      input.signal?.addEventListener('abort', abort, { once: true });
      if (input.signal?.aborted) {
        abort();
        return;
      }
      child.stdin.write(
        JSON.stringify({
          id,
          model: variant,
          path: input.path,
          modelDirectory: join(
            this.options.modelRoot ??
              join(homedir(), '.lucidity/speech/models'),
            input.modelId,
          ),
        }) + '\n',
      );
    });
  }

  private failChild(
    child: ChildProcessWithoutNullStreams,
    message: string,
  ): void {
    if (this.child !== child) return;
    this.pending?.reject(new Error(message));
    this.stopChild(child);
  }

  private stopChild(child: ChildProcessWithoutNullStreams): void {
    if (this.child === child) {
      this.child = undefined;
      clearTimeout(this.idleTimer);
    }
    child.kill('SIGTERM');
    const kill = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL');
    }, 1500);
    kill.unref();
  }

  dispose(): void {
    clearTimeout(this.idleTimer);
    this.pending?.reject(
      new DOMException('Transcription cancelled.', 'AbortError'),
    );
    if (this.child) this.stopChild(this.child);
  }
}
