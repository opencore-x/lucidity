import { View } from 'react-native';
import { useBarReserve } from '@/components/tabbar/barInset';

/**
 * Android twin of the SwiftUI `ListBottomInset`.
 *
 * Same job: an invisible final row reserving the floating tab bar's footprint so the last
 * real row is not tucked underneath it. The SwiftUI version is a `Spacer` carrying
 * `listRow*` modifiers to stop the grouped list drawing a cell around it; a plain RN
 * `View` in a `ScrollView` or `FlatList` needs none of that, it is just empty height.
 *
 * Reads the live inset rather than `initialWindowMetrics` like the iOS one. That module
 * snapshot is fixed at launch, and Android 15+ forces edge-to-edge with gesture and
 * three-button navigation giving different bottom insets that can change without a
 * relaunch.
 */
export function ListBottomInset() {
  // Not `useSafeAreaInsets().bottom`: the tab shell hands its scenes a zeroed bottom inset on
  // purpose, so reading it here reserved the bar's height without the home indicator under it.
  return <View style={{ height: useBarReserve() }} />;
}
