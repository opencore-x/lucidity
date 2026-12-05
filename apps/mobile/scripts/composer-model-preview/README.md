# Composer model labels

The real iOS composer and model sheet run against synthetic Codex and Claude catalogs. The model-loading hook and query cache are real; the room client, connection status and clipboard are mocked. No messages, inference requests or live settings changes are sent. The controls above the composer belong only to this fixture.

From `apps/mobile`, start the isolated Metro on 8099:

```sh
node scripts/composer-model-preview/start.cjs
```

Launch an installed compatible debug client on a booted iOS simulator, passing its UDID and bundle identifier:

```sh
xcrun simctl launch --terminate-running-process SIMULATOR_UDID APP_BUNDLE_ID -RCT_jsLocation localhost:8099
```

With `idb` and `idb_companion` connected to that simulator, run from the repository root:

```sh
python3 apps/mobile/scripts/composer-model-preview/verify-ios.py \
  --udid SIMULATOR_UDID \
  --output .context/composer-label-checks
```

`--idb /path/to/idb` overrides the CLI path. The script checks automatic selections, explicit effort, provider switching, cached labels while disconnected, account isolation, reconnection and a retained Claude session after the global provider changes to Codex. It also checks the model and effort picker labels and rejects any native accessibility label containing “Provider default.” Screenshots and results are written to the output directory. Start from a fresh app launch before repeating the script.

The catalog versions are examples for testing label resolution, not pinned production defaults. The main app uses the connected provider's catalog. Native verification here covers iOS; the Android composer shares the same label helpers but needs its own device check.

The worktree controls exercise the production conversation-scoped picker with a
synthetic computer-side settings map. From a fresh launch, run:

```sh
python3 apps/mobile/scripts/composer-model-preview/verify-workspaces-ios.py \
  --udid SIMULATOR_UDID --idb /path/to/idb --output .context/workspace-models
```

The check selects High in Worktree A and XHigh in Worktree B, checks Main and
shared defaults are unchanged, revisits A, reconnects, and edits the model of a
retained Claude conversation after the global default changed to Codex. The real
picker and composer share the same query; only the computer and catalogs are
synthetic. The fixture now taps the labelled Reasoning effort slider at its
High and XHigh stops. Supply `EXPO_PUBLIC_API_URL=http://127.0.0.1:8098` when starting Metro
if the checkout does not already have a valid API URL. The preview never contacts it.

The daemon regression separately runs the production coding pipeline into a
capture executor for A, B and Main and reopens its SQLite store. It verifies saved
model/effort isolation, restart persistence, provider affinity and the model/effort
actually handed to execution. It makes no paid inference calls.

On 28 October 2026, this worktree check passed on the iPhone 17 Pro simulator
(iOS 26.5, debug client 2399), including the light appearance and a retained Claude
model change. The XHigh row required scrolling in the medium-height sheet before
tapping. Android uses the same settings hook and passes type/lint checks; its
native picker was not exercised in this pass. Both app and computer must be
updated for conversation-scoped choices; the app disables edits on older computers.
