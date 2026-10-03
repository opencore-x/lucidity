import * as React from 'react';
import { Alert } from 'react-native';
import { GoalInputSchema, type GoalDetail, type CardStyle } from '@lucidity/shared';
import { GoalCardFace } from './goal-card';

export const GOAL_PREVIEW: GoalDetail = {
  goal: {
    id: '01900000-0000-7000-8000-000000000071',
    title: 'Launch Lucidity\nin October.',
    timeframe: { start: '2026-10-01', end: '2026-10-31', precision: 'month', timeZone: 'UTC' },
    status: 'active',
    tracking: true,
    reviews: ['weekly', 'monthly'],
    revision: 1,
    createdAt: '2026-10-01T08:00:00Z',
    updatedAt: '2026-10-19T08:00:00Z',
  },
  links: [],
  actions: [],
  checks: [
    {
      key: 'daily:2026-10-19',
      cadence: 'daily',
      start: '2026-10-13',
      end: '2026-10-19',
      checkedAt: '2026-10-19T08:00:00Z',
      signal: 'moving',
      summary: 'Sign-in is fixed. Store screenshots are next.',
      references: [],
      timeframe: { start: '2026-10-01', end: '2026-10-31', precision: 'month', timeZone: 'UTC' },
      evidence: [
        {
          key: 'sample:1',
          reference: { kind: 'task', id: '01900000-0000-7000-8000-000000000072' },
          at: '2026-10-18T08:00:00Z',
          kind: 'task_completed',
          title: 'Fix sign-in',
          available: true,
        },
        {
          key: 'sample:2',
          reference: { kind: 'note', id: '01900000-0000-7000-8000-000000000073' },
          at: '2026-10-16T08:00:00Z',
          kind: 'note_changed',
          title: 'Launch checklist',
          available: true,
        },
      ],
    },
  ],
};
export function GoalPreview({ variant, onFlip }: { variant: CardStyle; onFlip?: () => void }) {
  const [detail, setDetail] = React.useState(GOAL_PREVIEW);
  const [draft, setDraft] = React.useState(() => GoalInputSchema.parse(GOAL_PREVIEW.goal));
  return (
    <GoalCardFace
      detail={detail}
      variant={variant}
      draft={draft}
      onDraft={setDraft}
      onFlip={onFlip}
      preview
      now={new Date('2026-10-19T12:00:00Z')}
      onSave={async () => setDetail({ ...detail, goal: { ...detail.goal, ...draft } })}
      onOpen={() =>
        Alert.alert(
          'Example progress',
          '18 Oct · Sign-in fixed\n16 Oct · Launch checklist updated\n\nCreate a goal to track your own work.'
        )
      }
    />
  );
}
