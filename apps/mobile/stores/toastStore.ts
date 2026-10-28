import { create } from 'zustand';

interface ToastState {
  visible: boolean;
  message: string;
  onUndo: (() => void) | null;
  actionLabel: string;
  onSettings: (() => void) | null;
  timerId: ReturnType<typeof setTimeout> | null;
  showToast: (
    message: string,
    onUndo: () => void,
    options?: { onSettings?: () => void; actionLabel?: string; durationMs?: number }
  ) => void;
  hideToast: () => void;
  handleUndo: () => void;
  handleSettings: () => void;
}

const TOAST_DURATION = 4000;

export const useToastStore = create<ToastState>((set, get) => ({
  visible: false,
  message: '',
  actionLabel: 'Undo',
  onUndo: null,
  onSettings: null,
  timerId: null,

  showToast: (message, onUndo, options) => {
    const { timerId } = get();
    if (timerId) clearTimeout(timerId);

    const newTimerId = setTimeout(() => {
      set({ visible: false, message: '', actionLabel: 'Undo', onUndo: null, onSettings: null, timerId: null });
    }, options?.durationMs ?? TOAST_DURATION);

    set({
      visible: true,
      message,
      onUndo,
      actionLabel: options?.actionLabel ?? 'Undo',
      onSettings: options?.onSettings ?? null,
      timerId: newTimerId,
    });
  },

  hideToast: () => {
    const { timerId } = get();
    if (timerId) clearTimeout(timerId);
    set({ visible: false, message: '', actionLabel: 'Undo', onUndo: null, onSettings: null, timerId: null });
  },

  handleUndo: () => {
    const { onUndo } = get();
    get().hideToast();
    onUndo?.();
  },

  handleSettings: () => {
    const { onSettings } = get();
    get().hideToast();
    onSettings?.();
  },
}));
