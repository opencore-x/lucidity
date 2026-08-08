import { create } from 'zustand';
import type { RequestWithTask } from '@lucidity/shared';

interface RequestSheetState {
  /** The org this request belongs to. Set on open; the card can't exist without it. */
  organizationId: string | null;
  /** Set when editing an existing request, null when raising a new one. */
  request: RequestWithTask | null;
  /**
   * Fields Lucid heard and filled in. The card renders these; the person still has
   * to tap send. Nothing here is a commitment — it's a draft in a visible form,
   * which is the same confirmation rule the proposals queue enforces.
   */
  draft: RequestDraft | null;
  isPresented: boolean;

  openNew: (organizationId: string, draft?: RequestDraft) => void;
  openExisting: (organizationId: string, request: RequestWithTask) => void;
  close: () => void;
  onDismissed: () => void;
}

export type RequestDraft = {
  title?: string;
  quantity?: number | null;
  forProjectId?: string | null;
  neededBy?: Date | null;
  notes?: string | null;
};

/**
 * The procurement card, driven by state rather than an imperative ref — same shape
 * as projectSheetStore.
 *
 * One card, two doors. The Procurement tab's "New request" button opens it empty;
 * Lucid opens the same card with `draft` already filled from what it heard. That is
 * deliberate: the form IS the confirmation step, so both paths have to end at the
 * same visible, editable fields rather than one of them writing straight through.
 */
export const useRequestSheetStore = create<RequestSheetState>((set) => ({
  organizationId: null,
  request: null,
  draft: null,
  isPresented: false,

  openNew: (organizationId, draft) =>
    set({ organizationId, request: null, draft: draft ?? null, isPresented: true }),
  openExisting: (organizationId, request) =>
    set({ organizationId, request, draft: null, isPresented: true }),
  close: () => set({ isPresented: false }),
  onDismissed: () => set({ request: null, draft: null }),
}));
