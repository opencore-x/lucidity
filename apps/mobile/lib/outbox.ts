import { unconfirmedCodeError, type CodeRequest, type ComputerProvider, type FrozenCodeSend,
  type ProviderHandoff, type WorkspaceMode } from '@lucidity/shared';
import { attachmentEcho } from './attachmentPayload';
import type { ComposerImage } from './imageAttachments';
import type { AskCallbacks } from './roomClient';
import type { AskMessage } from '@/hooks/useLucidAsk';
import type { CodeReplyDraft } from './codeMessageReply';

/** The settings of a first attempt. A resend repeats them, so the computer sees the same request. */
export interface DispatchContext {
  resume?: string;
  afterRequestId?: string;
  switchTo?: { provider: ComputerProvider; handoff?: ProviderHandoff };
  mode?: WorkspaceMode;
  expectedBranch?: string;
  wire?: CodeRequest;
  frozen?: FrozenCodeSend;
}

/** A message that stays on the phone until the computer confirms it has it. */
export interface OutboxItem {
  /** The room request id, fixed for the life of the message so it can only run once. */
  id: string;
  /** The composer draft key: `chat`, `code:<repoId>` or `worker:<workerId>`. */
  key: string;
  computerId: string;
  revision?: string;
  text: string;
  images?: ComposerImage[];
  codeReply?: CodeReplyDraft;
  createdAt: number;
  repoId?: string;
  branch?: string;
  context?: string;
  spoken?: boolean;
  sent?: DispatchContext;
  /** Why it is still here. */
  note?: string;
  /** The computer or the phone cannot send it as it is. It waits for the user. */
  failed?: boolean;
}

/** A withdrawn item lives in the outbox file until its editable copy is durable. */
export interface OutboxEdit extends OutboxItem {
  key: 'queued-code-edit';
  editDraftKey: string;
}

export function isOutboxEdit(item: OutboxItem): item is OutboxEdit {
  return item.key === 'queued-code-edit' && 'editDraftKey' in item;
}

export type Attempt =
  | { state: 'accepted' }
  | { state: 'waiting'; note?: string }
  | { state: 'failed'; note: string };

/** A problem retrying cannot fix, such as an attachment that is gone from the phone. */
export class OutboxRejected extends Error {}

/**
 * Report whether a fresh request reached the computer. Until it has, connection trouble
 * is the outbox's to retry and never reaches the transcript. Once any frame arrives the
 * turn behaves like every other turn.
 */
export function trackDelivery(cb: AskCallbacks, settle: (attempt: Attempt) => void): AskCallbacks {
  let outcome: Attempt['state'] | undefined;
  const decide = (attempt: Attempt) => {
    if (outcome) return;
    outcome = attempt.state;
    settle(attempt);
  };
  const returned = () => outcome === 'waiting' || outcome === 'failed';
  return {
    ...cb,
    onAccepted: () => {
      decide({ state: 'accepted' });
      cb.onAccepted?.();
    },
    onError: (message, seq, code, failure) => {
      if (returned()) return;
      // A sequenced error is a saved outcome: the computer ran this turn.
      if (!outcome && seq === undefined)
        return decide(
          unconfirmedCodeError(code) === 'failed'
            ? { state: 'failed', note: message }
            : // A full disk is worth reading. The other codes clear without the user.
              { state: 'waiting', ...(code === 'disk_full' ? { note: message } : {}) }
        );
      decide({ state: 'accepted' });
      cb.onError(message, seq, code, failure);
    },
    onInterrupted: (message) => {
      if (returned()) return;
      if (!outcome) return decide({ state: 'waiting' });
      (cb.onInterrupted ?? ((text: string) => cb.onError(text)))(message);
    },
    onGaveUp: () => {
      if (returned()) return;
      if (!outcome) return decide({ state: 'waiting' });
      cb.onGaveUp?.();
    },
  };
}

const ROW = 'outbox:';
export const outboxRowId = (rowId: string) =>
  rowId.startsWith(ROW) ? rowId.slice(ROW.length) : undefined;

/** Saved messages as queue rows. One that is already in the transcript is not repeated. */
export function outboxRows(
  items: OutboxItem[],
  progress: Record<string, string>,
  messages: AskMessage[]
): AskMessage[] {
  const shown = new Set(messages.map((message) => message.requestId));
  return items
    .filter((item) => !shown.has(item.id))
    .flatMap((item): AskMessage[] => [
      {
        id: `${ROW}user:${item.id}`,
        role: 'user',
        text: item.text,
        requestId: item.id,
        images: item.images?.map(attachmentEcho),
        replyTo: item.codeReply?.source,
        codeReply: item.codeReply,
      },
      {
        id: `${ROW}${item.id}`,
        role: 'lucid',
        text: '',
        state: 'queued',
        requestId: item.id,
        note: progress[item.id] ?? item.note ?? 'Waiting to send',
        // A first attempt left the phone and was never confirmed.
        outbox: { failed: item.failed, unconfirmed: !!item.sent },
      },
    ]);
}

export interface OutboxHost {
  items(): OutboxItem[];
  add(item: OutboxItem): void | Promise<void>;
  patch(id: string, patch: Partial<OutboxItem>): void | Promise<void>;
  remove(id: string): void | Promise<void>;
  scope?(): unknown;
  /** Whether this message can be attempted now, and if not, what it is waiting for. */
  ready(item: OutboxItem): { ready: boolean; note?: string };
  attempt(item: OutboxItem): Promise<Attempt>;
}

const RETRY_MS = [5_000, 15_000, 60_000];

/** Sends each conversation's messages in order, one at a time. */
export class OutboxRunner {
  private running = new Map<string, string>();
  private delayed = new Map<string, { until: number; count: number }>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    private host: OutboxHost,
    private now: () => number = Date.now
  ) {}

  start() {
    this.stopped = false;
  }

  /** Whether this conversation already has a saved message, which a new one must follow. */
  holds(key: string) {
    return this.running.has(key) || this.host.items().some((item) => item.key === key);
  }

  /** Publish a new send only after its outbox write completes. */
  async submit(item: OutboxItem, attempt: () => Promise<Attempt>) {
    const scope = this.host.scope?.();
    const reserved = !this.holds(item.key);
    if (reserved) this.running.set(item.key, item.id);
    try { await this.host.add(item); }
    catch (error) {
      if (reserved) this.running.delete(item.key);
      this.kick();
      throw error;
    }
    if (reserved && !this.stopped && scope === this.host.scope?.()) {
      void this.run(item, attempt);
    } else {
      if (reserved) this.running.delete(item.key);
      this.kick();
    }
  }

  /** `reconnected` clears retry delays: the reason for waiting has likely gone. */
  kick(reconnected = false) {
    if (this.stopped) return;
    if (reconnected) this.delayed.clear();
    clearTimeout(this.timer);
    const seen = new Set<string>();
    let wake = Infinity;
    for (const item of this.host.items()) {
      // Only the oldest message of a conversation may move; a failed one holds the rest.
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      if (item.failed || this.running.has(item.key)) continue;
      const ready = this.host.ready(item);
      if (!ready.ready) {
        if (item.note !== ready.note) void Promise.resolve(this.host.patch(item.id, { note: ready.note })).catch(() => {});
        continue;
      }
      const delay = this.delayed.get(item.id);
      if (delay && delay.until > this.now()) {
        wake = Math.min(wake, delay.until);
        continue;
      }
      void this.run(item);
    }
    if (wake !== Infinity) this.timer = setTimeout(() => this.kick(), wake - this.now());
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async run(item: OutboxItem, send = () => this.host.attempt(item)) {
    this.running.set(item.key, item.id);
    const scope = this.host.scope?.();
    let attempt: Attempt;
    try {
      attempt = await send();
    } catch (error) {
      const note = error instanceof Error ? error.message : 'Could not send.';
      attempt = { state: error instanceof OutboxRejected ? 'failed' : 'waiting', note };
    }
    if (scope !== this.host.scope?.()) {
      this.running.delete(item.key);
      this.kick();
      return;
    }
    if (attempt.state === 'waiting') {
      const count = (this.delayed.get(item.id)?.count ?? 0) + 1;
      this.delayed.set(item.id, {
        count,
        until: this.now() + RETRY_MS[Math.min(count, RETRY_MS.length) - 1]!,
      });
    } else this.delayed.delete(item.id);
    try {
      if (attempt.state === 'accepted') await this.host.remove(item.id);
      else await this.host.patch(item.id, { note: attempt.note, failed: attempt.state === 'failed' });
    } catch {
      // Keep the committed item and back off if a local update fails.
      this.delayed.set(item.id, { count: 1, until: this.now() + RETRY_MS[0]! });
    } finally {
      this.running.delete(item.key);
      this.kick();
    }
  }
}
