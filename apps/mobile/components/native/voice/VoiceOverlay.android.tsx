/**
 * Android stand-in for the SwiftUI voice overlay. Mounted globally by the tab layout,
 * so a missing twin blanks every tab, not just voice.
 *
 * Voice is out of scope for the first Android build and it is more than a UI port:
 * `modules/parakeet-stt` declares `"platforms": ["ios"]` and FluidAudio underneath it
 * is Swift and CoreML, so there is no on-device speech engine on Android at all.
 * Nothing should open this, and if something does, nothing is the honest result.
 */
export function VoiceOverlay() {
  return null;
}
