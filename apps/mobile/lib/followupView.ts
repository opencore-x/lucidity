import type { LucidFollowup, LucidSource } from '@lucidity/shared';
export const followupSourceId = (source: LucidSource) =>
  source.kind === 'comment' ? source.commentId : source.messageId;
export const followupStateLabel: Record<LucidFollowup['state'], string> = {
  needs_details: 'Needs details',
  scheduled: 'Scheduled',
  delivered: 'Sent for delivery',
  resolved: 'Resolved',
  cancelled: 'Cancelled',
  unavailable: 'Source unavailable',
  expired: 'Delivery window passed',
};
export type FollowupDraft = Pick<
  LucidFollowup,
  'source' | 'kind' | 'text' | 'condition'
> & {
  revision: number;
  localDate: string;
  localTime: string;
  timeZone: string;
};
export function followupDraft(
  row: LucidFollowup,
  deviceZone: string,
): FollowupDraft {
  const timeZone = row.timeZone ?? deviceZone;
  const parts = row.scheduledAt
    ? new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date(row.scheduledAt))
    : [];
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    revision: row.revision,
    source: row.source,
    kind: row.kind,
    text: row.text ?? '',
    condition: row.condition,
    localDate: parts.length
      ? `${get('year')}-${get('month')}-${get('day')}`
      : '',
    localTime: parts.length ? `${get('hour')}:${get('minute')}` : '',
    timeZone,
  };
}
export function followupConditionKey(draft: FollowupDraft) {
  return draft.condition?.kind === 'reply'
    ? `reply:${draft.condition.userId}`
    : (draft.condition?.kind ?? '');
}
