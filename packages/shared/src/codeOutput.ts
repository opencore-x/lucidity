import { z } from 'zod';
import { HarnessStreamEventSchema } from './schemas/harness.js';

export const CODE_OUTPUT_PAGE_SIZE = 16;
export const CODE_OUTPUT_FRAME_BYTES = 64 * 1024;
export const CODE_OUTPUT_LEASE_MS = 5 * 60_000;
const identifier = z.string().min(1).max(256);
const cursor = z.number().int().nonnegative();

export const CodeOutputScopeSchema = z.strictObject({
  accountId: identifier, deviceId: identifier, computerId: identifier, generation: identifier,
  repoId: z.string().min(1).max(300), revision: identifier, requestId: z.uuidv7(),
  workspace: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('main') }),
    z.strictObject({ kind: z.literal('worker'), workerId: z.uuidv7() }),
  ]),
});
export type CodeOutputScope = z.infer<typeof CodeOutputScopeSchema>;
export const CodeOutputPullSchema = z.strictObject({ scope: CodeOutputScopeSchema, sinceSeq: cursor });
export type CodeOutputPull = z.infer<typeof CodeOutputPullSchema>;
export type CodeOutputSession = {
  permission: 'code-output';
  scope: CodeOutputScope;
  expiresAt: number;
  signal: AbortSignal;
};

export function sameCodeOutputScope(a: CodeOutputScope, b: CodeOutputScope): boolean {
  return a.accountId === b.accountId && a.deviceId === b.deviceId && a.computerId === b.computerId &&
    a.generation === b.generation && a.repoId === b.repoId && a.revision === b.revision && a.requestId === b.requestId &&
    a.workspace.kind === b.workspace.kind &&
    (a.workspace.kind === 'main' || (b.workspace.kind === 'worker' && a.workspace.workerId === b.workspace.workerId));
}

export function projectCodeOutput(input: unknown) {
  const parsed = HarnessStreamEventSchema.safeParse(input);
  if (!parsed.success) return;
  const event = parsed.data;
  switch (event.type) {
    case 'accepted': return { type: event.type, requestId: event.requestId, scope: event.scope };
    case 'done': {
      const { sessionId: _, ...reply } = event;
      return reply;
    }
    case 'delta':
    case 'tool_call':
    case 'code_result':
    case 'compaction':
    case 'error':
    case 'cancelled':
      return event;
    case 'queue_state': {
      const { blockedBy: _, ...state } = event;
      return state;
    }
    default: return;
  }
}
export type CodeOutputEvent = NonNullable<ReturnType<typeof projectCodeOutput>>;
export const isCodeOutputTerminal = (event: CodeOutputEvent) =>
  event.type === 'done' || event.type === 'cancelled' || event.type === 'error';

export const CodeOutputPageSchema = z.strictObject({
  state: z.literal('ready'),
  scope: CodeOutputScopeSchema,
  sinceSeq: cursor,
  frames: z.array(z.strictObject({ seq: cursor.positive(), event: z.unknown().optional() })).max(CODE_OUTPUT_PAGE_SIZE),
  terminal: z.boolean(),
});
export type CodeOutputPage = Omit<z.infer<typeof CodeOutputPageSchema>, 'frames'> & {
  frames: { seq: number; event?: CodeOutputEvent }[];
};
export type CodeOutputReply = CodeOutputPage | { state: 'denied' | 'unavailable' | 'history-required' };
