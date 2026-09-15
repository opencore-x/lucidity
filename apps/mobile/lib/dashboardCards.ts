import {
  validatedCardSegments,
  type AttentionBoardEntry,
  type CardStatementSegment,
  type StyledCardStatement,
  type Task,
} from '@lucidity/shared';
export type { StyledCardStatement } from '@lucidity/shared';

/** Also validate persisted cards: an older app may read styles written by a newer one. */
export function attentionCardStatement(board: AttentionBoardEntry): string | StyledCardStatement {
  const segments = validatedCardSegments(board.text, board.segments);
  return segments ? { text: board.text, segments } : board.text;
}

function statement(segments: CardStatementSegment[]): StyledCardStatement {
  return {
    text: segments.map((segment) => ('text' in segment ? segment.text : '')).join(''),
    segments,
  };
}

/** Use the Today screen's date buckets, excluding completed tasks and tomorrow. */
export function todayCardStatement(tasks: readonly Task[], todayEnd: Date): StyledCardStatement {
  const todayStart = new Date(todayEnd);
  todayStart.setDate(todayStart.getDate() - 1);
  let due = 0;
  let overdue = 0;
  for (const task of tasks) {
    if (task.status === 'completed' || !task.dueDate) continue;
    const date = new Date(task.dueDate);
    if (Number.isNaN(date.getTime()) || date >= todayEnd) continue;
    if (date < todayStart) overdue += 1;
    else due += 1;
  }
  if (!due && !overdue)
    return statement([
      { symbol: 'check' },
      { text: 'Nothing due today.', emphasis: true },
      { text: ' A little breathing room.' },
    ]);
  if (!due)
    return statement([
      { text: 'You have ' },
      { symbol: 'clock' },
      { text: `${overdue} overdue ${overdue === 1 ? 'task' : 'tasks'}`, emphasis: true },
      { text: ' to catch up on.' },
    ]);
  return statement([
    { text: 'You have ' },
    { symbol: 'sun' },
    { text: `${due} ${due === 1 ? 'task' : 'tasks'}`, emphasis: true },
    { text: ' due ' },
    { text: 'today', emphasis: true },
    ...(overdue
      ? [
          { text: ' and ' },
          { symbol: 'clock' as const },
          { text: `${overdue} overdue`, emphasis: true },
        ]
      : []),
    { text: '.' },
  ]);
}
