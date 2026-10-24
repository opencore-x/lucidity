import { create } from 'zustand';
import type { Task, TaskOccurrence } from '@lucidity/shared';

interface SheetState {
  taskStack: Task[];
  isPresented: boolean;
  occurrenceFocus: TaskOccurrence | null;
  commentFocus: { taskId: string; commentId: string } | null;
  clearCommentFocus: () => void;

  // Computed getters
  currentTask: () => Task | null;
  parentTask: () => Task | null;
  canGoBack: () => boolean;

  // Actions
  openSheet: (task: Task, occurrence?: TaskOccurrence, commentId?: string) => void;
  closeSheet: () => void;
  onDismissed: () => void;
  resetState: () => void;
  drillDown: (task: Task) => void;
  goBack: () => void;
  updateCurrentTask: (task: Task) => void;
  // Stacked-sheet helpers: each sheet level is identified by its index in taskStack.
  updateTaskAt: (depth: number, task: Task) => void;
  popToDepth: (depth: number) => void;
}

export const useSheetStore = create<SheetState>((set, get) => ({
  taskStack: [],
  isPresented: false,
  occurrenceFocus: null,
  commentFocus: null,
  clearCommentFocus: () => set({ commentFocus: null }),

  currentTask: () => {
    const stack = get().taskStack;
    return stack.length > 0 ? stack[stack.length - 1] : null;
  },

  parentTask: () => {
    const stack = get().taskStack;
    return stack.length > 1 ? stack[stack.length - 2] : null;
  },

  canGoBack: () => get().taskStack.length > 1,

  // Present the sheet on a fresh single-task stack. The native BottomSheet is
  // driven by `isPresented` (state), not an imperative ref.
  openSheet: (task, occurrence, commentId) => set({ taskStack: [task], isPresented: true, occurrenceFocus: occurrence ?? null, commentFocus: commentId ? { taskId: task.id, commentId } : null }),

  // Request dismissal. taskStack is cleared in onDismissed (after the sheet has
  // fully animated away) so the content doesn't blank mid-animation.
  closeSheet: () => set({ isPresented: false }),

  // Wired to the native BottomSheet `onDismiss` (fires post-animation).
  onDismissed: () => set({ taskStack: [], occurrenceFocus: null, commentFocus: null }),

  resetState: () => set({ taskStack: [], isPresented: false, occurrenceFocus: null, commentFocus: null }),

  drillDown: (task) =>
    set((state) => ({
      taskStack: [...state.taskStack, task],
    })),

  goBack: () =>
    set((state) => ({
      taskStack: state.taskStack.slice(0, -1),
    })),

  updateCurrentTask: (task) =>
    set((state) => ({
      taskStack: [...state.taskStack.slice(0, -1), task],
    })),

  // Replace the task at a specific stack depth (used by each stacked sheet level to
  // sync its own task after an edit/refetch, instead of always touching the top).
  updateTaskAt: (depth, task) =>
    set((state) => ({
      taskStack: state.taskStack.map((t, i) => (i === depth ? task : t)),
    })),

  // Truncate the stack to `depth`, dismissing that level and everything above it.
  // popToDepth(n) leaves levels [0, n); the back button at level n calls popToDepth(n).
  popToDepth: (depth) =>
    set((state) => ({
      taskStack: state.taskStack.slice(0, depth),
    })),
}));
