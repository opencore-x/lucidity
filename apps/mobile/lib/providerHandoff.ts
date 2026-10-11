import type { ComputerProvider, ProviderHandoff } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { transcriptMessages } from '@/lib/chat-transcript';

/**
 * Moving a conversation to the other provider (usually because its own ran out of allowance).
 * The switch is recorded as a notice in the transcript, so it survives a relaunch between the tap
 * and the next send, and the next turn carries the conversation so far to the new provider.
 */

export const PROVIDER_NAMES: Record<ComputerProvider, string> = { claude: 'Claude', codex: 'Codex' };

export type ProviderSwitch = { to: ComputerProvider; from: ComputerProvider };

export const otherProvider = (provider: ComputerProvider): ComputerProvider =>
  provider === 'claude' ? 'codex' : 'claude';

/** A switch whose new provider hasn't finished a turn yet. Any later notice supersedes it. */
export function pendingSwitch(messages: AskMessage[]): ProviderSwitch | undefined {
  const at = messages.findLastIndex((m) => m.role === 'notice');
  const notice = messages[at];
  if (!notice?.handoff) return undefined;
  const settled = messages.slice(at + 1).some((m) => m.role === 'lucid' && m.state === 'done');
  return settled ? undefined : notice.handoff;
}

/** Room under the wire's 120,000-character cap for the rest of the request. */
const MAX_TRANSCRIPT = 100_000;

function changedFiles(diff: string): string[] {
  const files = [...diff.matchAll(/^diff --git a\/\S+ b\/(\S+)$/gm)].map((m) => m[1]!);
  return files.length > 20 ? [...files.slice(0, 20), `and ${files.length - 20} more`] : files;
}

function toolSummary(tools: { name: string }[]): string {
  const counts = new Map<string, number>();
  for (const { name } of tools) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ');
}

/**
 * The conversation before the switch, written for the model rather than for sharing: replies in
 * full, tools and changed files as one line each. The code itself is in the working tree, so
 * diffs would only spend the new provider's context. The most recent messages win when trimmed.
 */
export function handoffTranscript(messages: AskMessage[], max = MAX_TRANSCRIPT): string {
  const at = messages.findLastIndex((m) => m.role === 'notice' && !!m.handoff);
  const blocks: string[] = [];
  for (const m of transcriptMessages(at >= 0 ? messages.slice(0, at) : messages)) {
    if (m.role === 'notice') {
      blocks.push(`[${m.text}]`);
      continue;
    }
    if (m.role === 'user') {
      const photos = m.images?.length ? `\n(${m.images.length} photo${m.images.length > 1 ? 's' : ''} attached)` : '';
      if (m.text.trim() || photos) blocks.push(`User:\n${m.handoffContext ? `${m.handoffContext}\n\n` : ''}${m.text.trim()}${photos}`);
      continue;
    }
    const lines: string[] = [];
    if (m.text.trim()) lines.push(m.text.trim());
    if (m.tools?.length) lines.push(`(Tools used: ${toolSummary(m.tools)})`);
    const changed = m.changes?.files ?? (m.diff?.trim() ? changedFiles(m.diff) : []);
    if (changed.length) {
      const where = m.mode === 'in-place' ? 'in the checkout' : `on ${m.branch ?? 'its branch'}`;
      lines.push(`(Changed, ${where}: ${changed.join(', ')})`);
    }
    if (m.state === 'error') lines.push(`(This turn failed${m.note ? `: ${m.note}` : ''})`);
    else if (m.state === 'interrupted' || m.state === 'incomplete' || m.state === 'cancelled')
      lines.push('(This reply was cut off)');
    if (lines.length) blocks.push(`Assistant:\n${lines.join('\n')}`);
  }
  const kept: string[] = [];
  // Leave room for the line saying how many earlier messages were left out.
  let size = 64;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (size + blocks[i]!.length + 2 > max) break;
    kept.unshift(blocks[i]!);
    size += blocks[i]!.length + 2;
  }
  if (!kept.length && blocks.length) kept.push(`…${blocks[blocks.length - 1]!.slice(-(max - 200))}`);
  else if (kept.length < blocks.length) kept.unshift(`[${blocks.length - kept.length} earlier messages left out]`);
  return kept.join('\n\n');
}

/** What the next turn sends while a switch is pending. The first turn carries the conversation;
 *  one queued behind it continues the new session and only needs the provider. */
export function switchFields(
  messages: AskMessage[],
  pending: ProviderSwitch,
  queuedBehindAnother: boolean
): { provider: ComputerProvider; handoff?: ProviderHandoff } {
  if (queuedBehindAnother) return { provider: pending.to };
  const transcript = handoffTranscript(messages);
  return transcript
    ? { provider: pending.to, handoff: { from: pending.from, transcript } }
    : { provider: pending.to };
}
