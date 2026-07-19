/**
 * Haptic seam for the tab bar.
 *
 * The reference fires a selection tick each time a drag crosses into a new tab zone, which is
 * most of what makes dragging across the pill feel like a physical control rather than a slider.
 * `expo-haptics` isn't a dependency of this app and adding one while nobody was awake to agree to
 * it seemed like the wrong call — it's a native module, so it also forces a rebuild of the dev
 * client rather than riding along in the JS bundle.
 *
 * So this is deliberately a no-op with one call site. Turning it on is:
 *
 *   npx expo install expo-haptics
 *
 * and then replacing the body with
 *
 *   Haptics.selectionAsync()
 *
 * Called from the UI thread, so anything real added here has to be scheduled back onto JS with
 * `scheduleOnRN` rather than invoked directly.
 */
export function selectionTick() {
  // intentionally empty — see above
}
