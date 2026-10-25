import { create } from 'zustand';

interface ToastState {
  visible: boolean;
  message: string;
  onUndo: (() => void) | null;
  onSettings: (() => void) | null;
  timerId: ReturnType<typeof setTimeout> | null;
  showToast: (message: string, onUndo: () => void, options?: { onSettings: () => void }) => void;
  hideToast: () => void;
  handleUndo: () => void;
  handleSettings: () => void;
}

const TOAST_DURATION = 4000;

export const useToastStore = create<ToastState>((set, get) => ({
  visible: false,
  message: '',
  onUndo: null,
  onSettings: null,
  timerId: null,

  showToast: (message, onUndo, options) => {
    const { timerId } = get();
    if (timerId) clearTimeout(timerId);

    const newTimerId = setTimeout(() => {
      set({ visible: false, message: '', onUndo: null, onSettings: null, timerId: null });
    }, TOAST_DURATION);

    set({
      visible: true,
      message,
      onUndo,
      onSettings: options?.onSettings ?? null,
      timerId: newTimerId,
    });
  },

  hideToast: () => {
    const { timerId } = get();
    if (timerId) clearTimeout(timerId);
    set({ visible: false, message: '', onUndo: null, onSettings: null, timerId: null });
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
