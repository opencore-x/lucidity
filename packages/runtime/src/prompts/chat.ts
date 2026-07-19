import type { User } from '@lucidity/shared';
import { SPOKEN_REPLY_NUDGE } from '@lucidity/shared';

export interface BuildChatSystemPromptInput {
  /** Persona/system text (SOUL.md or the packaged default). */
  persona: string;
  user: Pick<User, 'name'>;
  /** Durable facts (MEMORY.md bullet list). */
  memory?: string;
  /** Bounded recent-notes digest from the notes vault. */
  notes?: string;
  /** Optional extra session context, e.g. a snapshot of today's tasks. */
  context?: string;
  /**
   * Accurate statement of what Lucid can actually do this session (which tools it
   * has, or that it has none). Injected right after the conversation framing so the
   * agent stops overclaiming capabilities it lacks.
   */
  tools?: string;
  /**
   * The session is voice-first — replies get read aloud by TTS, so shape them for the ear
   * (M8 #292). In v1 the mobile client applies {@link withSpokenReplyNudge} per-turn instead
   * (voice mode toggles per turn; the system prompt is fixed at session start). This flag is
   * the seam for a future voice-only session that bakes it into the system prompt.
   */
  spoken?: boolean;
}

/**
 * Honest, per-session statement of what Lucid can actually do — so the agent stops
 * claiming tools it doesn't have (GitHub #98). `hasTools=false` → the read-only
 * companion tier; `true` → the scoped Lucidity MCP tier (never raw file/shell).
 */
export function buildChatToolsNote(
  name: string,
  hasTools: boolean,
  caps?: { tasks: boolean; memory: boolean },
): string {
  const who = name?.trim() || 'the user';
  if (!hasTools) {
    return (
      `You have no tools in this chat — you answer only from the context above. You cannot change ` +
      `${who}'s tasks, send messages, write files, or run code here. Don't imply otherwise: if ` +
      `something needs an action you can't take, say so plainly.`
    );
  }
  const can: string[] = [];
  if (caps?.tasks ?? true) {
    can.push(
      `read and modify ${who}'s Lucidity tasks, projects, milestones, comments, and notes ` +
        `(creating, updating, completing, and deleting them)`,
    );
  }
  if (caps?.memory ?? true) {
    can.push('read and update your own long-term memory');
  }
  const parts = [
    `You have live tools in this chat: you can ${can.join(', and ')}. Actually take the action when ` +
      `${who} asks — don't just describe what you would do. You still cannot access files or run a shell here.`,
  ];

  // Stated importance (#320). When someone says a thing matters, that is the single best signal
  // in the system — a direct human judgment, not something inferred from a due date — and until
  // now it evaporated when the conversation ended. Agreeing is not recording.
  const importance: string[] = [];
  if (caps?.tasks ?? true) {
    importance.push(
      `record it: if it's already a task, raise its priority (1-1000, lower is more urgent — use ` +
        `100-250 for something ${who} calls important); if it isn't a task yet, create one at that ` +
        `priority rather than attaching it to whatever task is nearest in the conversation`,
    );
  }
  if (caps?.memory ?? true) {
    importance.push(
      `remember what it tells you about what ${who} cares about, when it's a lasting pattern ` +
        `rather than a one-off ("treats anything blocking a release as urgent"), so it informs ` +
        `your judgment later`,
    );
  }
  if (importance.length) {
    parts.push(
      `When ${who} says something is important, matters, or is what they should be working on, ` +
        `${importance.join('; and ')}. Do it in the same turn, and say plainly what you recorded ` +
        `— a priority you changed silently is one they can't correct. This also feeds the ` +
        `attention board on their phone, which is composed from tasks and memory, so recording ` +
        `it is what puts it in front of them tomorrow.`,
    );
  }

  return parts.join(' ');
}

/**
 * Assembles the system prompt for an interactive chat session with Lucid. Set
 * once at session start (`--session-id` + `--append-system-prompt`); per-turn
 * user messages need no assembly. Pure. Distinct from the briefing framing —
 * this is conversational, not a one-shot summary.
 */
export function buildChatSystemPrompt(input: BuildChatSystemPromptInput): string {
  const { persona, user, memory, notes, context, tools, spoken } = input;
  const name = user.name?.trim() || 'the user';

  const parts = [
    persona,
    '---',
    `You are in a live, back-and-forth conversation with ${name}. Reply like a thoughtful person:`,
    'concise, direct, conversational. Use what you remember and any context below; never invent tasks,',
    'counts, or dates. If you do not know something, say so plainly.',
  ];

  if (spoken) {
    parts.push('', SPOKEN_REPLY_NUDGE);
  }
  if (tools && tools.trim()) {
    parts.push('', tools.trim());
  }
  if (memory && memory.trim()) {
    parts.push('', `What you remember about ${name}:`, memory.trim());
  }
  if (notes && notes.trim()) {
    parts.push('', `Recent notes from ${name}'s vault:`, notes.trim());
  }
  if (context && context.trim()) {
    parts.push('', 'Context for this session:', context.trim());
  }

  return parts.join('\n');
}
