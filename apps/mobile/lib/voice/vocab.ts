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

/** Apple suggests keeping the whole list around a hundred phrases. */
const MAX_PHRASES = 100;

/**
 * The fixed words plus your own project, milestone and organization names, for recognizers that
 * take a vocabulary (Apple's). Names are what gets misheard: "Neucleosoft" came through as
 * "nucleus of". Each is cut to how it would be said: "neucleosoft/K5" is "neucleosoft K5", and
 * "M10: Journal — Lucid knows what's happening" is "Journal". Parakeet takes no vocabulary, so
 * Fast mode also puts misheard names back after the fact (`repairNames` in @lucidity/shared).
 */
export function spokenVocabulary(names: readonly string[]): string[] {
  const said = names
    .map((name) =>
      name
        .replace(/^M\d+(?:\.\d+)?:\s*/, '')
        .split(/\s+[—–-]\s+|\s*\(/)[0]!
        .replace(/[/:_]/g, ' ')
        .replace(/[^\p{L}\p{N}\s'&.+-]/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((name) => name.length > 2 && name.split(' ').length <= 4);
  return [...new Set([...LUCID_VOCAB, ...said])].slice(0, MAX_PHRASES);
}
