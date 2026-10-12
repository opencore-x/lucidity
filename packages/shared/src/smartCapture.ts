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

/** Bump when the disclosure below changes in a way people should agree to again. */
export const AI_CONSENT_VERSION = '2026-10-12';

/**
 * The one wording of what is sent and to whom, shown before anything is transmitted.
 * It names the recipients on purpose: that is the point of asking.
 */
export const AI_CONSENT_DISCLOSURE = {
  title: 'Allow AI features?',
  body: 'Lucidity can suggest a project and date for a new task, spot a duplicate, and carry out the quick actions you speak or type. To do that it sends the task or instruction text, your project and milestone names, and the titles, dates and status of related tasks to Vercel’s AI Gateway and TypeSafe’s Jev model. Lucidity keeps what you asked for 14 days to improve quick actions. Notes, journal entries and audio are never sent. You can turn this off at any time in Settings.',
  allow: 'Allow',
  decline: 'Not now',
} as const;

export const AiConsentInputSchema = z.object({ granted: z.boolean() }).strict();

export type AiConsent = {
  /** The account has AI features to turn on. Nobody else is asked. */
  available: boolean;
  /** null until the person has answered. */
  granted: boolean | null;
  decidedAt: string | null;
};

/** The `code` on a 403 from an AI route when the only thing missing is consent. */
export const AI_CONSENT_REQUIRED = 'ai_consent_required';
