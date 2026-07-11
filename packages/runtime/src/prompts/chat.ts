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
  return (
    `You have live tools in this chat: you can ${can.join(', and ')}. Actually take the action when ` +
    `${who} asks — don't just describe what you would do. You still cannot access files or run a shell here.`
  );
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
