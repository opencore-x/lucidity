/**
 * Haptic seam for the tab bar.
 *
 * Fires a selection tick each time a drag crosses into a new tab zone, which is most of what
 * makes dragging across the pill feel like a physical control rather than a slider.
 *
 * Called from the UI thread, so callers schedule this back onto JS with `scheduleOnRN` rather
 * than invoking it directly.
 */
import * as Haptics from 'expo-haptics';

export function selectionTick() {
  Haptics.selectionAsync().catch(() => {
    // haptics are best-effort — a device without a Taptic Engine just no-ops
  });
}
