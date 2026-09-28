# Dashboard layout regression

This fixture renders the real Dashboard, SwiftUI pager, native card shell and habit card inside a native navigation stack. Three synthetic cards replace account data; action buttons open a screen with a keyboard. No account or API is needed. The floating tab bar is omitted.

From `apps/mobile`, start the isolated Metro on 8099:

```sh
node scripts/deck-layout-preview/start.cjs
```

Use an already installed, compatible iOS debug client on a booted simulator. Pass that simulator's UDID and its app bundle identifier explicitly; this fixture should not run on a personal phone.

```sh
xcrun simctl launch --terminate-running-process SIMULATOR_UDID APP_BUNDLE_ID -RCT_jsLocation localhost:8099
```

With `idb` and `idb_companion` installed and connected to that simulator, run from the repository root:

```sh
python3 apps/mobile/scripts/deck-layout-preview/verify-ios.py \
  --udid SIMULATOR_UDID \
  --output .context/deck-layout-checks
```

`--idb /path/to/idb` overrides the CLI path. The checks target a portrait iPhone at default text size. They use the native accessibility tree to measure the visible card and its gap to the pager after keyboard dismissal, navigation, swiping between cards, content refresh, theme changes and the habit editor. Each card must retain its width-derived 3:4 frame and original top position. Screenshots and measured results are saved to the output directory. The controls screen also supports manual checks at other text sizes.

Before the fix, returning from the keyboard screen reduced a 408 × 544-point card to 408 × 436 points and left a blank band above it. The native regression catches that change without adding production test hooks or changing the Dashboard layout in the fixture.
