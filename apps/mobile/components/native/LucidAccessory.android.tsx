/**
 * Android stand-in for the SwiftUI chat accessory.
 *
 * The real one is `@expo/ui/swift-ui` throughout, and it is mounted by
 * `app/(tabs)/_layout.tsx` above every tab, so without a twin here a SwiftUI view
 * that Android cannot resolve takes down the whole tab shell rather than just the
 * accessory. Rendering nothing keeps every tab reachable.
 *
 * Deliberately null rather than a half-built port: the accessory belongs to the
 * chat surface, which the first Android build does not ship. Replace it when the
 * chat surface lands, not before.
 */
export function LucidAccessory() {
  return null;
}
