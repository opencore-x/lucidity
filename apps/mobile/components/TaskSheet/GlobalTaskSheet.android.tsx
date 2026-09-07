/**
 * Android placeholder for the global task sheet.
 *
 * It is mounted at the root above every screen, so an unresolvable SwiftUI view here blanks
 * the whole app rather than just the sheet. Rendering nothing keeps everything else reachable.
 *
 * The real one is 1,332 lines and opens over every screen, so tapping a task on Android does
 * nothing at all until it is ported. That is its own task, and until it lands this file is the
 * reason the rest of the app can be built and looked at.
 */
export function GlobalTaskSheet() {
  return null;
}
