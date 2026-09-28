import { create } from 'zustand';
export const usePreview = create(() => ({ accepted: false }));
export function beginLocalAccountDeletion() {
  usePreview.setState({ accepted: true });
}

export const saveDeletionMarker = async () => {};
export const forgetDeletionMarker = async () => {};
