import { z } from 'zod';
import { commentMentionTokens } from './commentMentions.js';
import { InvocationRoutingSchema } from './repositoryRouting.js';

/** An explicit agent address in new prose, never a quoted example or code sample. */
export function hasLucidMention(content: string): boolean {
  let fence: string | undefined;
  let quoted = false;
  const prose = content.split('\n').map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = undefined;
      return '';
    }
    if (marker) { fence = marker; return ''; }
    if (!line.trim()) quoted = false;
    if (/^ {0,3}>/.test(line)) quoted = true;
    if (quoted || /^( {4}|\t)/.test(line)) return '';
    return line;
  }).join('\n').replace(
    /"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?<!\w)'[^'\n]*'(?!\w)|<(code|pre)\b[^>]*>[\s\S]*?<\/\1>/gi,
    '',
  );
  return commentMentionTokens(prose).some(({ handle }) => handle === 'lucid');
}

export const LucidSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('comment'), taskId: z.uuid(), commentId: z.uuid() }),
  z.object({ kind: z.literal('message'), conversationId: z.uuid(), messageId: z.uuid() }),
]);

export const LucidInvocationSchema = z.object({
  id: z.uuid(),
  source: LucidSourceSchema,
  invokerId: z.uuid(),
  status: z.enum(['queued', 'running', 'completed', 'stopped', 'failed', 'invalidated']),
  replyId: z.uuid(),
  hasPrivateReply: z.boolean().optional(),
  sharedReplyId: z.uuid().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Requester-only status, never a provider error or raw tool output. */
  detail: z.string(),
  routingState: InvocationRoutingSchema.shape.state.optional(),
  hasFollowup: z.boolean().optional(),
});

export type LucidSource = z.infer<typeof LucidSourceSchema>;
export type LucidInvocation = z.infer<typeof LucidInvocationSchema>;

export type LucidMentionCandidate = { kind: 'lucid'; name: 'Lucid'; handle: 'lucid' };

/** Initial shared context; the invocation may retrieve more through explicit MCP tools. */
export type LucidInvocationContext = {
  invocationId: string;
  source: LucidSource;
  invoker: { id: string; name: string; handle: string | null };
  participants?: Array<{ id: string; name: string; handle: string | null }>;
  instruction: string;
  requestedAt?: string;
  discussionHasMore?: boolean;
  task?: { title: string; description: string | null; [field: string]: unknown };
  discussion: Array<{ id: string; author: string; kind: 'human' | 'agent'; content: string; authorId?: string; authorHandle?: string | null; createdAt?: string; replyToId?: string | null }>;
};
