import { z } from 'zod';

export const CaptureContextSchema = z.object({
  capturedAt: z.iso.datetime({ offset: true }),
  timeZone: z.string().min(1).max(100).refine(value => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
  }, 'Use an IANA timezone'),
  source: z.enum(['app', 'web', 'watch', 'shortcut', 'mcp', 'daemon', 'api']),
  // Explicit selection of Inbox/no date can be distinguished from an untouched default.
  lockedFields: z.array(z.enum(['project', 'date'])).max(2).optional(),
  // Automated producers must explicitly request analysis of an unstructured capture.
  analyze: z.boolean().optional(),
  // A task made by voice in Fast mode: the words heard, and whether the phone or Jev read them.
  // Lets a later review compare the title with what was actually said.
  heard: z.string().trim().min(1).max(500).optional(),
  readBy: z.enum(['phone', 'jev']).optional(),
});
export type CaptureContext = z.infer<typeof CaptureContextSchema>;

/** Omitted fields are untouched defaults; explicit null means Inbox/no date. */
export function createCaptureContext(source: 'app' | 'web', input: {
  projectId?: string | null;
  dueDate?: unknown;
  captureContext?: CaptureContext;
}): CaptureContext {
  const existing = input.captureContext;
  return {
    capturedAt: new Date().toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    source,
    ...existing,
    lockedFields: [...new Set([
      ...(existing?.lockedFields ?? []),
      ...(input.projectId !== undefined ? ['project' as const] : []),
      ...(input.dueDate !== undefined ? ['date' as const] : []),
    ])],
  };
}

/** Preserve the captured calendar date and show timed deadlines in their original zone. */
export function formatCapturedDueDate(task: {
  dueDate?: Date | string | null;
  dueDatePrecision?: 'date' | 'time' | null;
  dueTimeZone?: string | null;
}): { label: string; dateInputValue: string } | null {
  if (!task.dueDate || !task.dueDatePrecision || !task.dueTimeZone) return null;
  try {
    const date = new Date(task.dueDate);
    const timeZone = task.dueTimeZone;
    const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
    const part = (type: string) => parts.find(p => p.type === type)!.value;
    const label = new Intl.DateTimeFormat('en', {
      timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
      ...(task.dueDatePrecision === 'time' ? { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' } as const : {}),
    }).format(date);
    return { label, dateInputValue: `${part('year')}-${part('month')}-${part('day')}` };
  } catch { return null; }
}

export type SmartCaptureReview = {
  status: 'pending' | 'processing' | 'ready' | 'applied' | 'dismissed' | 'undone' | 'skipped' | 'failed' | 'stale';
  project?: { id: string; name: string };
  date?: { dueDate: string; label: string; precision: 'date' | 'time'; timeZone: string };
  duplicate?: { id: string; title: string };
  message?: string;
  pollAfterMs?: number | null;
};
