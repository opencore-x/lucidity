import type { GoalDetail } from '@lucidity/shared';

export function taskGoalOptions(goals: GoalDetail[], taskId: string) {
  return goals
    .map(({ goal, links }) => ({
      value: goal.id,
      label: goal.status === 'archived' ? `${goal.title} (archived)` : goal.title,
      selected: links.some(
        (link) => link.kind === 'task' && link.id === taskId && link.state === 'active',
      ),
      archived: goal.status === 'archived',
    }))
    .filter((option) => !option.archived || option.selected)
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function taskGoalLinkWrite(detail: GoalDetail, taskId: string) {
  const linked = detail.links.some(
    (link) => link.kind === 'task' && link.id === taskId && link.state === 'active',
  );
  return {
    path: `/${detail.goal.id}/links`,
    method: 'PUT',
    body: {
      kind: 'task',
      id: taskId,
      revision: detail.goal.revision,
      source: 'manual',
      reason: linked ? 'Disconnected by you from the task.' : 'Connected by you from the task.',
      // Remember removals so automatic discovery cannot immediately re-add them.
      state: linked ? 'rejected' : 'active',
    },
  };
}
