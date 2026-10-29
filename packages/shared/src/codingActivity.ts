import { z } from 'zod';

export const CodingActivityPhaseSchema = z.enum([
  'working', 'reading', 'editing', 'command', 'needs_input', 'reply_ready', 'failed', 'stopped',
]);
const label = z.string().min(1).max(160).regex(/^[^\u0000-\u001f\u007f]*$/);
export const CodingActivitySessionSchema = z.object({
  id: z.uuid(),
  repoId: label,
  workerId: z.uuid().nullable(),
  title: label,
  phase: CodingActivityPhaseSchema,
  startedAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
}).strict();
export const CodingActivitySnapshotSchema = z.object({
  type: z.literal('coding_activity'),
  protocol: z.literal(1),
  computerId: z.string().min(1).max(128),
  revision: z.number().int().nonnegative(),
  sessions: z.array(CodingActivitySessionSchema).max(32),
}).strict();
export type CodingActivitySession = z.infer<typeof CodingActivitySessionSchema>;
export type CodingActivitySnapshot = z.infer<typeof CodingActivitySnapshotSchema>;
export type CodingActivityPhase = CodingActivitySession['phase'];

export function codingActivityIsRunning(phase: CodingActivityPhase): boolean {
  return !['reply_ready', 'failed', 'stopped'].includes(phase);
}

export function codingActivityOrder(a: CodingActivitySession, b: CodingActivitySession): number {
  const rank = (s: CodingActivitySession) => s.phase === 'needs_input' ? 0
    : s.phase === 'failed' ? 1 : codingActivityIsRunning(s.phase) ? 2 : 3;
  return rank(a) - rank(b) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
}

export const CODING_ACTIVITY_LABELS: Record<CodingActivityPhase, string> = {
  working: 'Working', reading: 'Reading files', editing: 'Editing files', command: 'Running a command',
  needs_input: 'Needs your input', reply_ready: 'Reply ready', failed: 'Needs checking', stopped: 'Stopped',
};
