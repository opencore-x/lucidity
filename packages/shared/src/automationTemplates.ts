import type { AutomationSource } from './automations.js';

/** Starting briefs, not executable privileges. The runner controls available actions. */
export const AUTOMATION_TEMPLATES = [
  {
    id: 'custom',
    name: 'Start from an idea',
    description: 'Describe something you want Lucid to prepare for you.',
    brief: '',
    sources: [] as AutomationSource[],
  },
  {
    id: 'daily-briefing',
    name: 'Daily briefing',
    description: 'Start the day with priorities and upcoming work.',
    brief:
      'Prepare a short morning briefing from my tasks. Highlight what matters today, overdue work and a realistic first step. Link to the source tasks. Save the briefing here for me to read.',
    sources: ['tasks'] as AutomationSource[],
  },
  {
    id: 'weekly-plan',
    name: 'Weekly plan',
    description: 'Review unfinished work and suggest a plan.',
    brief:
      'Review my unfinished tasks and upcoming deadlines. Propose a manageable plan for the coming week, explain the priorities, and link to the source tasks. Suggest changes for review without modifying tasks.',
    sources: ['tasks'] as AutomationSource[],
  },
  {
    id: 'notes-review',
    name: 'Notes review',
    description: 'Find themes and follow-ups in your notes.',
    brief:
      'Review my recent notes. Summarize the main themes, unresolved questions and useful follow-ups. Include source note paths. Save your suggestions here without editing the notes.',
    sources: ['notes'] as AutomationSource[],
  },
  {
    id: 'ui-designer',
    name: 'UI designer',
    description: 'Explore visual directions in Figma using your references.',
    brief: '',
    sources: [] as AutomationSource[],
  },
] as const;
export type AutomationTemplateId = (typeof AUTOMATION_TEMPLATES)[number]['id'];
export const AUTOMATION_SOURCE_LABELS: Record<AutomationSource, string> = {
  tasks: 'Tasks',
  journal: 'Journal',
  notes: 'Notes',
  repository: 'Project files',
  github: 'GitHub issues',
  web: 'Web research',
};
export function isSystemAutomation(id: string) {
  return ['builtin:prune', 'builtin:extraction'].includes(id);
}
