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

## Wide shelves

Windows at least 700 points wide use the production shelf layout. The fixture supplies nine synthetic cards, including real Focus, GitHub, Goal, weekly-review and habit presentations. Narrow windows retain the original three-card fixture and pager checks above. The bottom tab bar is omitted from this fixture; the production dashboard continues to reserve its space.

Set `EXPO_PUBLIC_API_URL=http://127.0.0.1:3127` when starting Metro if the checkout has no API URL. The fixture does not call that service. The GitHub contribution hooks use synthetic data, and the existing habit preview store keeps edits local to the fixture.

The native shelf test uses the installed `com.lucidity.app.dev` client on an existing iPad simulator:

```sh
ruby apps/mobile/scripts/deck-layout-preview/create-ui-tests.rb .context/deck-shelves/ui-tests
xcodebuild test \
  -project .context/deck-shelves/ui-tests/DeckShelfUITests.xcodeproj \
  -scheme DeckShelfUITests \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UDID' \
  -derivedDataPath .context/deck-shelves/build \
  -resultBundlePath .context/deck-shelves/check.xcresult \
  -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO
```

Use a Ruby installation with the existing `xcodeproj` gem. Do not create a simulator for this test. It verifies landscape row alignment, column navigation, opening a card action, and retaining the habit editor across rotation. It captures both appearances. Restore portrait orientation after testing.

Also check `xcrun simctl ui SIMULATOR_UDID content_size accessibility-large`: the shelf should switch to one row, long content should scroll inside each card, and actions should remain readable. Restore the original content size afterwards. Geometry and anchor tests are in `lib/deckShelf.test.ts`; these cover short windows, large text, odd card counts, reorder/removal and resizing. Android bundle compilation and `check-android` are separate checks and do not establish native Android or Mac acceptance.
