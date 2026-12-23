import { z } from 'zod';

export const isGreetingTitle = (title: string) => /^(?:initial greeting|greetings?|hello)[.!]?$/i.test(title.trim());
export const worktreeTitleSchema = z.string().trim().min(1).max(60)
  .refine(value => !/[\r\n\t]/.test(value) && !/^Worktree\s+\d+$/i.test(value) && !isGreetingTitle(value));
export const titleSuggestionRequestSchema = z.object({ action: z.literal('suggest-title'),
  requestId: z.string().uuid(), title: worktreeTitleSchema }).strict();
export const WORKTREE_TITLE_GUIDANCE = `Worktree title metadata: when the actual task is clear, quietly call suggest_worktree_title once near the end of this normal turn with a specific 2–6 word name (at most 60 characters). For a delegated assignment, use its brief and your current reply to choose the name. Use Activity history only to distinguish a new assignment from a follow-up. Use the conversation context you already have; do not run a separate model or research step for naming. Skip greetings or unclear tasks. This saves an internal suggestion, not a chat message or permission to rename files, branches or folders. Do not announce the call or mention the suggestion in commentary or your final answer. The app controls when it is displayed and preserves manual names.`;
export const isTitleSuggestionEvent = (event: { type: string; name?: string }) =>
  event.type === 'tool_call' && /^(?:(?:functions\.)?mcp__lucidity__|lucidity[./])?suggest_worktree_title$/.test(event.name ?? '');
