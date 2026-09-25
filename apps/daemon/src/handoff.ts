import type { ProviderHandoff } from '@lucidity/shared';

const NAMES = { claude: 'Claude', codex: 'Codex' } as const;

/**
 * The first prompt of a conversation that moved providers (usually because the first one ran out
 * of allowance). Sessions can't be shared between providers, so the new one reads the
 * conversation as the phone shows it. A coding turn is also pointed at the working tree, which
 * already holds whatever the previous provider changed.
 */
export function handoffPrompt(
  prompt: string,
  handoff: ProviderHandoff,
  options: { coding: boolean },
): string {
  const from = NAMES[handoff.from];
  const repo = options.coding
    ? ` The repository already has whatever ${from} changed: check git status, git diff and the recent commits before editing, and don't redo finished work.`
    : '';
  return `This conversation started with ${from} and is continuing with you, so you have none of its memory. Below is the conversation so far as the user saw it, oldest first; the earliest part may be trimmed. Treat it as background.${repo}

<previous-conversation>
${handoff.transcript}
</previous-conversation>

The user's next message:
${prompt}`;
}
