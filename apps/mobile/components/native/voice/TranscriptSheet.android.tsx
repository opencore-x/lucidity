/**
 * Android stand-in for the SwiftUI transcript sheet. Same reason as its sibling
 * `VoiceOverlay.android.tsx`: mounted globally, and there is no Android speech engine
 * to produce a transcript for it to show.
 */
export function TranscriptSheet() {
  return null;
}
