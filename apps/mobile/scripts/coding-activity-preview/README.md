# Coding Live Activity preview

Build an isolated SwiftUI host with the production WidgetKit extension:

```sh
node apps/mobile/scripts/coding-activity-preview/build.cjs
xcodebuild -project /tmp/lucidity-coding-preview/package/ios/HelloWorld.xcodeproj \
  -target HelloWorld -sdk iphonesimulator -configuration Debug ARCHS=arm64 \
  CODE_SIGNING_ALLOWED=NO SYMROOT=/tmp/lucidity-coding-preview/products \
  OBJROOT=/tmp/lucidity-coding-preview/objects build
```

Install `products/Debug-iphonesimulator/ActivityPreview.app` on a dedicated simulator, then launch `com.lucidity.activitypreview`. It creates synthetic sessions in a local ActivityKit activity and renders the production card in the host for inspection. `--stale` starts the disconnected example. Change Simulator text size to check the single-row accessibility layout. The host contains no account or APNs credentials and does not connect to a daemon.

The host preview is not evidence of locked-phone delivery. Real APNs, app suspension, token rotation, account cleanup and session links require the main signed app and deployed API. See [the current checkpoint](../../../../../docs/coding-live-activities.md).
