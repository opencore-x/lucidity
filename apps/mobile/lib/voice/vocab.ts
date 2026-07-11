/**
 * Domain vocabulary fed to the STT engine as recognition bias (Apple `contextualStrings`,
 * later Whisper `initial_prompt`). Apple's recognizer will still fumble much of this — that's
 * expected and exactly why on-device Whisper (#296) exists — but biasing recovers the common
 * terms, and it's free. Keep it short; a huge list dilutes the bias.
 */
export const LUCID_VOCAB = [
  'Lucid',
  'Lucidity',
  'MCP',
  'Turborepo',
  'Drizzle',
  'Hono',
  'Expo',
  'Neon',
  'Clerk',
  'Zustand',
  'NativeWind',
  'Render',
  'worktree',
  'subtask',
  'milestone',
  'pnpm',
  'TypeScript',
  'Zod',
  'Claude',
];
