# Coding Live Activity preview

Build an isolated SwiftUI host with the production WidgetKit extension:

```sh
node apps/mobile/scripts/coding-activity-preview/build.cjs
xcodebuild -project /tmp/lucidity-coding-preview/package/ios/HelloWorld.xcodeproj \
  -target HelloWorld -sdk iphonesimulator -configuration Debug ARCHS=arm64 \
  CODE_SIGNING_ALLOWED=NO SYMROOT=/tmp/lucidity-coding-preview/products \
  OBJROOT=/tmp/lucidity-coding-preview/objects build
```

Use the existing iPad Pro 13-inch (M5), iOS 26.5 (`0EAD49CE-A319-4DD9-B0B3-A6237FB27971`). Do not create an iPhone simulator without approval. Install `products/Debug-iphonesimulator/ActivityPreview.app`, then launch `com.lucidity.activitypreview`. This separate bundle preserves the installed Lucidity apps and their data. Never erase the simulator or uninstall Lucidity for this check.

The fixture creates synthetic sessions in a local ActivityKit activity and renders the production card in the host for inspection. `--stale` starts the disconnected example. The host contains no account or APNs credentials and does not connect to a daemon.

For the actual Lock Screen, send idb's `LOCK` button once to lock and once to wake. The companion socket is `/tmp/idb/<UDID>_companion.sock`; Python's `idb.grpc.client.Client.button(HIDButtonType.LOCK)` works with the installed fb-idb package. Inspect the accessibility tree and accept only the permission naming **Activity preview**. Use `xcrun simctl io <UDID> screenshot <path>` to capture the system screen. At `accessibility-large` text size the card shows one row and overflow. Save and restore the original `simctl ui` appearance and content-size values after testing. These active, stale and larger-text Lock Screen checks passed on 29 October 2026.

The host preview is not evidence of locked-phone delivery. Real APNs, app suspension, token rotation, account cleanup and session links require the main signed app and deployed API. See [the current checkpoint](../../../../../docs/coding-live-activities.md).
