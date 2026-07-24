import { AudioLines } from 'lucide-react-native';

/**
 * Lucid's mark — the glyph on the detached voice button in the tab bar.
 *
 * PLACEHOLDER. Right now it's a stock lucide `AudioLines` (a waveform), which reads as "voice" and
 * matches the button's job of firing the spoken overlay. It's deliberately its own component so the
 * hand-drawn Lucid mark can be dropped in here — swap the body for a `react-native-svg` mark (both
 * `react-native-svg` and its `Svg`/`Path` primitives are already installed) and every place that
 * renders Lucid updates at once. Keep the `size`/`color`/`strokeWidth` contract so callers don't
 * change; a fill-based mark can ignore `strokeWidth`.
 */
export function LucidMark({
  size,
  color,
  strokeWidth,
}: {
  size: number;
  color: string;
  strokeWidth: number;
}) {
  return <AudioLines size={size} color={color} strokeWidth={strokeWidth} />;
}
