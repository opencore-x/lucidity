import * as React from 'react';
import {
  completeProject,
  parseQuickAdd,
  projectSuggestions,
  type QuickAddProject,
  type QuickAddToken,
} from '@lucidity/shared/quick-add';
import {
  applyChoices,
  quickAddDraft,
  quickAddProjects,
  rewriteForChoice,
  type QuickAddChoice,
  type QuickAddDraft,
} from '@/lib/quickAdd';
import { useProjects } from './useProjects';
import { taskTitleInput } from '@/lib/taskInput';

export type QuickAddConfig = {
  /** Where `#` may file the task. Omit (or pass none) to leave `#` as plain text. */
  projects?: QuickAddProject[];
  /** Recognise dates and times. Defaults to true. */
  dates?: boolean;
};

export type QuickAdd = {
  tokens: QuickAddToken[];
  suggestions: ReturnType<typeof projectSuggestions>;
  projects: QuickAddProject[];
  /** Leave the words as they are and stop recognising them. */
  keepAsText: (key: string) => void;
  /** Rewrites the field's words to the new value; falls back to an override if it can't. */
  choose: (key: string, choice: QuickAddChoice) => void;
  /** The text with the `#fragment` at the end replaced by the chosen project. */
  complete: (text: string, project: QuickAddProject) => string;
  draft: (text: string) => QuickAddDraft;
};

/**
 * Live recognition for the task composer. Pure parsing on every change: nothing here waits on
 * the network, so it keeps up with typing and dictation alike.
 */
export function useQuickAdd(
  text: string,
  config: QuickAddConfig | undefined,
  /** Write new text into the field, used when a chip change rewrites the words. */
  onRewrite: (next: string) => void
): QuickAdd | null {
  const [ignore, setIgnore] = React.useState<string[]>([]);
  const [choices, setChoices] = React.useState<Record<string, QuickAddChoice>>({});
  const projects = config?.projects;
  const dates = config?.dates;
  const enabled = !!config;

  // Kept-as-text phrases and picked values live as long as the composer does. The task composers
  // unmount after every send, so the next capture always starts clean.
  // `now` is kept with the chips so sending reads the words the same way they were shown: "at 6"
  // typed at 5:59 and sent at 6:01 would otherwise become tomorrow.
  const { tokens, now } = React.useMemo(() => {
    const now = new Date();
    if (!enabled || !text.trim()) return { tokens: [], now };
    const found = parseQuickAdd(taskTitleInput(text), { now, projects, dates, ignore });
    return { tokens: applyChoices(found, choices), now };
  }, [enabled, text, projects, dates, ignore, choices]);

  const suggestions = React.useMemo(
    () => (enabled && projects?.length && taskTitleInput(text).length === text.length
      ? projectSuggestions(text, projects, 4) : null),
    [enabled, text, projects]
  );

  const keepAsText = React.useCallback((key: string) => setIgnore((prev) => [...prev, key]), []);
  const choose = React.useCallback(
    (key: string, choice: QuickAddChoice) => {
      // The chip may have been opened before the last keystroke, so fall back to its kind.
      const token = tokens.find((t) => t.key === key) ?? tokens.find((t) => t.kind === choice.kind);
      const next = token ? rewriteForChoice(text, token, choice, projects ?? [], now, ignore) : null;
      if (next !== null) onRewrite(next);
      else setChoices((prev) => ({ ...prev, [key]: choice }));
    },
    [tokens, text, projects, now, ignore, onRewrite]
  );
  const complete = React.useCallback(
    (current: string, project: QuickAddProject) => {
      if (taskTitleInput(current).length !== current.length) return current;
      const s = projectSuggestions(current, projects ?? [], 50);
      return s ? completeProject(current, s.start, project) : current;
    },
    [projects]
  );
  // Re-parsed from the text actually being sent: the SwiftUI field can hold a character or two
  // more than the last change callback delivered (see CLAUDE.md), and stale ranges would cut the
  // title in the wrong place.
  const draft = React.useCallback(
    (current: string) =>
      quickAddDraft(
        current,
        applyChoices(parseQuickAdd(taskTitleInput(current), { now, projects, dates, ignore }), choices),
        ignore
      ),
    [now, projects, dates, ignore, choices]
  );

  if (!enabled) return null;
  return { tokens, suggestions, projects: projects ?? [], keepAsText, choose, complete, draft };
}

/** The projects `#` may name on this device: the cached list, minus what a task can't be filed into. */
export function useQuickAddProjects(): QuickAddProject[] {
  const { data } = useProjects();
  return React.useMemo(() => quickAddProjects(data), [data]);
}
